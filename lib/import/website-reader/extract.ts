import { ALL_MAKES, getModelsForMake } from "../../constants/car-data";
import { extractJsonLd, extractMeta, mainContentImages, visibleLines } from "./html";

export type FieldName =
  | "make"
  | "model"
  | "variant"
  | "year"
  | "price"
  | "mileage"
  | "fuel_type"
  | "transmission"
  | "body_type"
  | "color"
  | "drive_type"
  | "engine_cc"
  | "doors"
  | "seats"
  | "condition"
  | "stock_id"
  | "description"
  | "availability";

export type FieldSource = "structured_data" | "spec_table" | "page_title" | "ai";
export type FieldValue = { value: string | number; source: FieldSource };
export type FieldConflict = {
  field: FieldName;
  values: Array<{ source: FieldSource; value: string | number }>;
};

export type ExtractedVehicle = {
  url: string;
  title: string | null;
  isVehiclePage: boolean;
  fields: Partial<Record<FieldName, FieldValue>>;
  images: string[];
  features: string[];
  conflicts: FieldConflict[];
  /** Photo count the page itself states, e.g. "1 / 15". */
  statedPhotoCount: number | null;
  warnings: string[];
};

type RawFields = Partial<Record<FieldName, string | number>>;

const NUMERIC_FIELDS: ReadonlySet<FieldName> = new Set([
  "year",
  "price",
  "mileage",
  "engine_cc",
  "doors",
  "seats",
]);

const PLACEHOLDER = /^(|-+|n\/?a|none|not stated|not specified|unknown|ask our team|ask us|tba|tbc|call|poa)$/i;

/** Labels dealers use in a specification table, mapped to our fields. */
const SPEC_LABELS: Record<string, FieldName> = {
  make: "make",
  brand: "make",
  manufacturer: "make",
  model: "model",
  variant: "variant",
  trim: "variant",
  grade: "variant",
  year: "year",
  "year of manufacture": "year",
  yom: "year",
  "model year": "year",
  mileage: "mileage",
  odometer: "mileage",
  engine: "engine_cc",
  "engine size": "engine_cc",
  "engine capacity": "engine_cc",
  fuel: "fuel_type",
  "fuel type": "fuel_type",
  transmission: "transmission",
  gearbox: "transmission",
  drive: "drive_type",
  "drive type": "drive_type",
  drivetrain: "drive_type",
  "body type": "body_type",
  body: "body_type",
  colour: "color",
  color: "color",
  "exterior colour": "color",
  "exterior color": "color",
  doors: "doors",
  seats: "seats",
  condition: "condition",
  "stock number": "stock_id",
  "stock no": "stock_id",
  "stock id": "stock_id",
  "ref no": "stock_id",
  reference: "stock_id",
  price: "price",
  "cash price": "price",
  "selling price": "price",
};

const FEATURE_HEADING = /^(key |standard |vehicle )?(features|equipment|extras)( (and|&) options)?:?$/i;
const SECTION_HEADING = /^(description|overview|about( this (car|vehicle))?|details|specifications?|key specs|vehicle information|.*financ.*|.*payment.*|enquir.*|contact.*)$/i;

function normalizeLabel(line: string) {
  return line.toLowerCase().replace(/[:：]\s*$/, "").replace(/\s+/g, " ").trim();
}

export function parseNumber(field: FieldName, raw: string | number): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    // A bare engine size below 20 is litres, not cubic centimetres.
    return field === "engine_cc" && raw > 0 && raw < 20 ? Math.round(raw * 1000) : raw;
  }
  const text = raw.replace(/,/g, "").trim();

  if (field === "engine_cc") {
    const cc = /(\d{3,5})\s*cc/i.exec(text);
    if (cc) return Number(cc[1]);
    const litres = /(\d(?:\.\d)?)\s*l(?:itres?)?\b/i.exec(text);
    if (litres) return Math.round(Number(litres[1]) * 1000);
    const bare = /^\d{3,5}$/.exec(text);
    return bare ? Number(bare[0]) : null;
  }

  if (field === "price") {
    const amount = /(\d+(?:\.\d+)?)\s*(m|million)?\b/i.exec(text);
    if (!amount) return null;
    const value = Number(amount[1]) * (amount[2] ? 1_000_000 : 1);
    return value > 0 ? Math.round(value) : null;
  }

  const number = /\d+(?:\.\d+)?/.exec(text);
  if (!number) return null;
  const value = Number(number[0]);

  if (field === "year") {
    return value >= 1950 && value <= new Date().getFullYear() + 1 ? value : null;
  }
  return value;
}

function normalizeCondition(raw: string) {
  const text = raw.toLowerCase();
  if (/foreign|import|ex[- ]?(japan|uk)/.test(text)) return "foreign_used";
  if (/local|kenyan/.test(text) || /^used$/.test(text.trim())) return "locally_used";
  if (/\bnew\b/.test(text)) return "new";
  return null;
}

function normalizeAvailability(raw: string) {
  const text = raw.toLowerCase();
  if (/soldout|outofstock|discontinued|\bsold\b/.test(text)) return "sold";
  if (/reserved|preorder|presale/.test(text)) return "reserved";
  if (/instock|in stock|available|limitedavailability/.test(text)) return "available";
  return null;
}

function titleCase(value: string) {
  if (value.length <= 4 && value === value.toUpperCase()) return value;
  return value === value.toLowerCase() || value === value.toUpperCase()
    ? value.toLowerCase().replace(/(^|[\s-/])([a-z])/g, (_, lead: string, letter: string) => lead + letter.toUpperCase())
    : value;
}

/** Turn one raw value into the form Autolist stores, or null when it carries no information. */
export function normalizeField(field: FieldName, raw: unknown): string | number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  if (typeof raw === "string" && PLACEHOLDER.test(raw.trim())) return null;

  if (NUMERIC_FIELDS.has(field)) return parseNumber(field, raw);

  const text = String(raw).replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (field === "condition") return normalizeCondition(text);
  if (field === "availability") return normalizeAvailability(text);
  if (field === "stock_id" || field === "description" || field === "model" || field === "variant") return text;
  if (field === "fuel_type" || field === "transmission" || field === "body_type" || field === "color") {
    return titleCase(text);
  }
  if (field === "make") {
    if (!/[a-z]{2}/i.test(text)) return null;
    return ALL_MAKES.find((make) => make.toLowerCase() === text.toLowerCase()) ?? titleCase(text);
  }
  return text;
}

function typesOf(node: Record<string, unknown>) {
  const type = node["@type"];
  return (Array.isArray(type) ? type : [type]).filter((value): value is string => typeof value === "string");
}

function nameOf(value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const node = value as Record<string, unknown>;
    return node.name ?? node.value ?? null;
  }
  return value;
}

function firstObject(value: unknown) {
  const candidate = Array.isArray(value) ? value[0] : value;
  return candidate && typeof candidate === "object" ? (candidate as Record<string, unknown>) : null;
}

function resolveImage(value: unknown, baseUrl: string) {
  const raw = typeof value === "string" ? value : nameOf((value as Record<string, unknown>)?.url ?? null);
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw, baseUrl);
    // Unwrap framework image optimisers so we keep the original file.
    const inner = url.pathname.endsWith("/_next/image") ? url.searchParams.get("url") : null;
    return inner ? new URL(inner, baseUrl).toString() : url.toString();
  } catch {
    return null;
  }
}

/** Layer 1: schema.org Vehicle / Car / Product markup the site publishes for search engines. */
export function readStructuredData(html: string, pageUrl: string) {
  const nodes = extractJsonLd(html);
  const rank = (node: Record<string, unknown>) => {
    const types = typesOf(node);
    if (types.some((type) => /^(Vehicle|Car|Motorcycle|BusOrCoach|MotorizedBicycle)$/.test(type))) return 2;
    return types.includes("Product") && node.offers ? 1 : 0;
  };
  const node = nodes.filter((candidate) => rank(candidate) > 0).sort((a, b) => rank(b) - rank(a))[0];
  if (!node) return null;

  const offer = firstObject(node.offers);
  const engine = firstObject(node.vehicleEngine);
  const raw: Partial<Record<FieldName, unknown>> = {
    make: nameOf(node.brand) ?? nameOf(node.manufacturer),
    model: nameOf(node.model),
    variant: node.vehicleConfiguration,
    year: node.vehicleModelDate ?? node.modelDate ?? node.productionDate,
    price: offer?.price ?? offer?.lowPrice,
    mileage: nameOf(node.mileageFromOdometer),
    fuel_type: node.fuelType,
    transmission: node.vehicleTransmission,
    body_type: node.bodyType,
    color: node.color,
    drive_type: node.driveWheelConfiguration,
    engine_cc: nameOf(engine?.engineDisplacement) ?? null,
    doors: node.numberOfDoors,
    seats: node.vehicleSeatingCapacity ?? node.seatingCapacity,
    condition: offer?.itemCondition ?? node.itemCondition,
    stock_id: node.sku ?? node.productID ?? node.vehicleIdentificationNumber,
    description: node.description,
    availability: offer?.availability,
  };

  const fields: RawFields = {};
  for (const [field, value] of Object.entries(raw) as Array<[FieldName, unknown]>) {
    const normalized = normalizeField(field, value);
    if (normalized !== null) fields[field] = normalized;
  }

  const images = (Array.isArray(node.image) ? node.image : node.image ? [node.image] : [])
    .map((image) => resolveImage(image, pageUrl))
    .filter((image): image is string => Boolean(image));

  return {
    title: typeof node.name === "string" ? node.name.trim() : null,
    currency: typeof offer?.priceCurrency === "string" ? offer.priceCurrency : null,
    fields,
    images: Array.from(new Set(images)),
  };
}

/** Layer 2: the visible "Make / Toyota / Year / 2020" specification table, read by its labels. */
export function readSpecTable(lines: string[]) {
  const fields: RawFields = {};
  const features: string[] = [];
  let hits = 0;

  const assign = (field: FieldName, value: string) => {
    if (field in fields) return;
    const normalized = normalizeField(field, value);
    if (normalized === null) return;
    fields[field] = normalized;
    hits += 1;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const inline = /^([A-Za-z /]{2,24})[:：]\s*(\S.*)$/.exec(line);
    if (inline && SPEC_LABELS[normalizeLabel(inline[1])]) {
      assign(SPEC_LABELS[normalizeLabel(inline[1])], inline[2]);
      continue;
    }

    const label = normalizeLabel(line);
    const next = lines[index + 1];
    if (SPEC_LABELS[label] && next !== undefined && !SPEC_LABELS[normalizeLabel(next)]) {
      assign(SPEC_LABELS[label], next);
      continue;
    }

    if (label === "description" && next && !("description" in fields) && !SECTION_HEADING.test(next)) {
      fields.description = next;
      continue;
    }

    if (FEATURE_HEADING.test(line) && features.length === 0) {
      for (let cursor = index + 1; cursor < lines.length && features.length < 80; cursor += 1) {
        const candidate = lines[cursor];
        if (SECTION_HEADING.test(candidate) || SPEC_LABELS[normalizeLabel(candidate)] || candidate.length > 48) break;
        if (/[a-z]/i.test(candidate)) features.push(candidate);
      }
    }
  }

  return { fields, features: Array.from(new Set(features)), hits };
}

/** Layer 3: year, make, model and price from the page title, checked against our make catalogue. */
export function readPageTitle(title: string) {
  const fields: RawFields = {};
  const year = /\b(19[5-9]\d|20[0-4]\d)\b/.exec(title);
  if (year) {
    const parsed = parseNumber("year", year[1]);
    if (parsed !== null) fields.year = parsed;
  }

  const price = /\b(?:ksh?s?|kes)\.?\s*([\d,.]+\s*(?:m|million)?)/i.exec(title);
  if (price) {
    const parsed = parseNumber("price", price[1]);
    if (parsed !== null && parsed >= 10_000) fields.price = parsed;
  }

  const haystack = ` ${title.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const key = (value: string) => ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const make = [...ALL_MAKES].sort((a, b) => b.length - a.length).find((name) => haystack.includes(key(name)));
  if (make) {
    fields.make = make;
    const model = getModelsForMake(make)
      .slice()
      .sort((a, b) => b.length - a.length)
      .find((name) => haystack.includes(key(name)));
    if (model) fields.model = model;
  }

  return fields;
}

function comparable(value: string | number) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function agrees(field: FieldName, a: string | number, b: string | number) {
  if (typeof a === "number" && typeof b === "number") return a === b;
  const left = comparable(a);
  const right = comparable(b);
  if (left === right) return true;
  // "CX-5 XD-L" and "CX-5" describe the same model at different detail.
  return (field === "model" || field === "description" || field === "variant") &&
    (left.includes(right) || right.includes(left));
}

/** How many photos the page says the gallery holds ("1 / 15", "15 photos"). */
export function readStatedPhotoCount(lines: string[]) {
  for (let index = 0; index < lines.length; index += 1) {
    const joined = /^1\s*\/\s*(\d{1,3})$/.exec(lines[index]);
    if (joined) return Number(joined[1]);
    if (lines[index] === "1" && lines[index + 1] === "/" && /^\d{1,3}$/.test(lines[index + 2] ?? "")) {
      return Number(lines[index + 2]);
    }
    const photos = /^(\d{1,3})\s+(photos|images|pictures)$/i.exec(lines[index]);
    if (photos) return Number(photos[1]);
  }
  return null;
}

function imagePath(url: string) {
  const parsed = new URL(url);
  return parsed.origin + parsed.pathname;
}

function imageDirectory(url: string) {
  const parsed = new URL(url);
  return parsed.origin + parsed.pathname.slice(0, parsed.pathname.lastIndexOf("/") + 1);
}

/**
 * Read one page with every deterministic layer and merge the results.
 * Earlier layers win; a later layer that disagrees is recorded as a conflict
 * so the dealer sees it instead of us choosing silently.
 */
export function extractVehicle(html: string, pageUrl: string): ExtractedVehicle {
  const lines = visibleLines(html);
  const meta = extractMeta(html);
  const structured = readStructuredData(html, pageUrl);
  const table = readSpecTable(lines);
  const pageTitle = readPageTitle(meta["og:title"] || meta.title || "");

  const layers: Array<{ source: FieldSource; fields: RawFields }> = [
    { source: "structured_data", fields: structured?.fields ?? {} },
    { source: "spec_table", fields: table.fields },
    { source: "page_title", fields: pageTitle },
  ];

  const fields: ExtractedVehicle["fields"] = {};
  const conflicts: FieldConflict[] = [];
  for (const layer of layers) {
    for (const [field, value] of Object.entries(layer.fields) as Array<[FieldName, string | number]>) {
      const existing = fields[field];
      if (!existing) {
        fields[field] = { value, source: layer.source };
      } else if (!agrees(field, existing.value, value)) {
        const conflict = conflicts.find((entry) => entry.field === field);
        if (conflict) conflict.values.push({ source: layer.source, value });
        else conflicts.push({ field, values: [{ ...existing }, { source: layer.source, value }].map(({ source, value: v }) => ({ source, value: v })) });
      }
    }
  }

  const warnings: string[] = [];
  if (structured?.currency && structured.currency !== "KES") {
    warnings.push(`Price is in ${structured.currency}, not KES.`);
  }

  const statedPhotoCount = readStatedPhotoCount(lines);
  let images = structured?.images ?? [];
  if (images.length === 0 && meta["og:image"]) {
    const fallback = resolveImage(meta["og:image"], pageUrl);
    if (fallback) images = [fallback];
  }
  if (statedPhotoCount && images.length > 0 && images.length < statedPhotoCount) {
    // Structured data often lists only part of the gallery. Add page images
    // served from the same folder, but never more than the page says exist.
    // Page copies often carry resize parameters ("?w=640"); compare by path.
    const directories = new Set(images.map(imageDirectory));
    const keepQuery = images.some((image) => new URL(image).search);
    const byPath = new Map(images.map((image) => [imagePath(image), image] as [string, string]));
    for (const candidate of mainContentImages(html, pageUrl)) {
      const image = resolveImage(candidate, pageUrl);
      if (!image || !directories.has(imageDirectory(image)) || byPath.has(imagePath(image))) continue;
      byPath.set(imagePath(image), keepQuery ? image : imagePath(image));
    }
    if (byPath.size <= statedPhotoCount) images = Array.from(byPath.values());
  }
  if (statedPhotoCount && images.length < statedPhotoCount) {
    warnings.push(`Found ${images.length} of ${statedPhotoCount} photos.`);
  }

  // Without structured data, the table itself must describe one car. Search
  // filters on an index page also say "Make" and "Model" but give no year or price.
  const tableDescribesCar = Boolean(
    table.fields.make && table.fields.model && (table.fields.year || table.fields.price) && table.hits >= 4
  );
  const isVehiclePage = Boolean(structured) || tableDescribesCar;

  return {
    url: pageUrl,
    title: structured?.title ?? meta["og:title"] ?? meta.title ?? null,
    isVehiclePage,
    fields,
    images,
    features: table.features,
    conflicts,
    statedPhotoCount,
    warnings,
  };
}

export type ReviewOutcome = "ready" | "needs_details" | "set_aside";

const CORE_FIELDS: FieldName[] = ["make", "model", "year", "price"];

/** Sort a read page into the same three piles the dealer review screen will show. */
export function classifyVehicle(vehicle: ExtractedVehicle) {
  if (!vehicle.isVehiclePage) {
    return { outcome: "set_aside" as ReviewOutcome, reasons: ["Not a vehicle page."] };
  }
  if (vehicle.fields.availability?.value === "sold") {
    return { outcome: "set_aside" as ReviewOutcome, reasons: ["Marked as sold on the website."] };
  }

  const reasons = [
    ...CORE_FIELDS.filter((field) => !vehicle.fields[field]).map((field) => `Missing ${field}.`),
    ...(vehicle.images.length === 0 ? ["No photos found."] : []),
    ...vehicle.conflicts.map(
      (conflict) =>
        `Website shows two values for ${conflict.field}: ${conflict.values.map((entry) => entry.value).join(" / ")}.`
    ),
  ];

  return { outcome: (reasons.length ? "needs_details" : "ready") as ReviewOutcome, reasons };
}
