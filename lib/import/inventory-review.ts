import { GLOBAL_CAR_FEATURE_MASTER } from "@/lib/constants/marketplace";
import { normalizeField, parseNumber } from "./website-reader/extract";
import type { SiteReadItem } from "./website-reader/read-site";

export const PILOT_WEBSITES = ["urbandrive.co.ke", "lanchestermotors.co.ke"];

/** Keeps copying and processing a car's photos inside the request time limit. */
export const MAX_SOURCE_PHOTOS = 20;
export const SOURCE_PHOTO_BATCH = 4;

export type ReviewVehicle = {
  key: string;
  stockId: string;
  url?: string;
  title: string;
  make: string;
  model: string;
  year: string;
  price: string;
  mileage: string;
  condition: string;
  fuel: string;
  transmission: string;
  description: string;
  photos: string[];
  features: string[];
  unconfirmedFeatures: string[];
  notes: string[];
  outcome: "ready" | "needs_details" | "set_aside" | "duplicate" | "draft" | "linked";
  listingId?: string;
};

const aliases: Record<string, string> = {
  "power windows": "Electric Windows",
  "reverse camera": "Rear Parking Camera",
  "bluetooth car kit": "Bluetooth Connectivity",
  "am/fm radio": "Radio",
};

const featureNames = new Map(GLOBAL_CAR_FEATURE_MASTER.map(({ id, label }) => [label.toLowerCase(), id]));

export function mapReviewFeatures(labels: string[]) {
  const features = new Set<string>();
  const unconfirmed = new Set<string>();
  for (const label of labels) {
    const key = label.trim().toLowerCase();
    const match = featureNames.get(aliases[key]?.toLowerCase() ?? key);
    if (match) features.add(match);
    else if (key) unconfirmed.add(label);
  }
  return { features: [...features], unconfirmedFeatures: [...unconfirmed] };
}

export function toReviewVehicle(item: SiteReadItem): ReviewVehicle {
  const source = item.vehicle;
  const get = (field: keyof NonNullable<typeof source>["fields"]) => String(source?.fields[field]?.value ?? "");
  return {
    key: item.url,
    stockId: get("stock_id"),
    url: item.url,
    title: source?.title ?? item.url,
    make: get("make"),
    model: get("model"),
    year: get("year"),
    price: get("price"),
    mileage: get("mileage"),
    condition: get("condition"),
    fuel: get("fuel_type"),
    transmission: get("transmission"),
    description: get("description").slice(0, 800),
    photos: source?.images.slice(0, 40) ?? [],
    ...mapReviewFeatures(source?.features ?? []),
    notes: [...item.reasons, ...(source?.warnings ?? []), ...(source?.isVehiclePage && !get("stock_id") ? ["Missing stock ID."] : [])],
    outcome: item.outcome === "ready" && !get("stock_id") ? "needs_details" : item.outcome,
  };
}

/** Ordinary website pages. Sold, unreadable and skipped rows stay visible to the dealer. */
export function isNonVehiclePage(row: ReviewVehicle) {
  return row.outcome === "set_aside" && row.notes.includes("Not a vehicle page.");
}

export function csvReviewVehicles(rows: string[][], columns: Record<string, number>): ReviewVehicle[] {
  if (rows.length < 2) throw new Error("Add at least one vehicle below the CSV header.");
  if (["stock_id", "make", "model", "year", "price"].some((field) => columns[field] == null)) {
    throw new Error("Map Stock ID, Make, Model, Year and Price to CSV columns.");
  }

  const seen = new Set<string>();
  return rows.slice(1).map((row, index) => {
    const get = (name: string) => (row[columns[name]] ?? "").slice(0, 800);
    const stockId = get("stock_id").slice(0, 160);
    const make = get("make").slice(0, 100);
    const model = get("model").slice(0, 100);
    const year = parseNumber("year", get("year"));
    const price = parseNumber("price", get("price"));
    const mileage = parseNumber("mileage", get("mileage"));
    const notes: string[] = [];
    if (!stockId) notes.push("Missing stock ID.");
    if (!make || !model) notes.push("Missing make or model.");
    if (!year || !price) notes.push("Enter a valid year and price in KSh.");
    if (row.length !== rows[0].length) notes.push("The row has a different number of columns from the header.");
    const duplicate = Boolean(stockId) && seen.has(stockId.toLowerCase());
    if (stockId) seen.add(stockId.toLowerCase());
    if (duplicate) notes.push("This stock ID appears earlier in the spreadsheet.");

    return {
      key: String(index + 2),
      stockId,
      title: [year, make, model].filter(Boolean).join(" ") || `CSV row ${index + 2}`,
      make,
      model,
      year: year?.toString() ?? "",
      price: price?.toString() ?? "",
      mileage: mileage?.toString() ?? "",
      condition: String(normalizeField("condition", get("condition")) ?? ""),
      fuel: get("fuel").slice(0, 80),
      transmission: get("transmission").slice(0, 80),
      description: get("description"),
      photos: get("photo_urls").split(/[;\n]/).map((url) => url.trim()).filter((url) => /^https:\/\/[^\s]+$/i.test(url)),
      ...mapReviewFeatures(get("features").split(/[;\n]/).map((label) => label.trim())),
      notes,
      outcome: duplicate ? "duplicate" : notes.length ? "needs_details" : "ready",
    };
  });
}
