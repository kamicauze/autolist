import { normalizeField, type ExtractedVehicle, type FieldName } from "./extract";

/** Fields the model may propose. Identity and status fields stay deterministic. */
const AI_FIELDS: FieldName[] = [
  "make",
  "model",
  "variant",
  "year",
  "price",
  "mileage",
  "fuel_type",
  "transmission",
  "body_type",
  "color",
  "drive_type",
  "engine_cc",
  "condition",
];

export type AiVehicleAnswer = Partial<Record<FieldName, string | number | null>> & {
  features?: unknown;
};

export type AiGenerate = (input: {
  prompt: string;
  maxTokens?: number;
  timeoutMs?: number;
}) => Promise<{ data: AiVehicleAnswer } | null>;

const MAX_PAGE_CHARACTERS = 6000;

export function missingAiFields(vehicle: ExtractedVehicle) {
  return AI_FIELDS.filter((field) => !vehicle.fields[field]);
}

export function buildAiPrompt(vehicle: ExtractedVehicle, pageLines: string[], missing: FieldName[]) {
  const known = Object.fromEntries(
    Object.entries(vehicle.fields).map(([field, entry]) => [field, entry?.value])
  );

  return [
    "You read one vehicle page from a Kenyan car dealer's website.",
    "Return a JSON object with only these keys: " + [...missing, "features"].join(", ") + ".",
    "Rules:",
    "- Use only facts written in PAGE TEXT. Never guess or use outside knowledge.",
    "- Use null when the page does not state a value.",
    "- year, price (KES), mileage (km) and engine_cc are plain numbers.",
    '- condition is "new", "foreign_used" or "locally_used".',
    "- features is an array of equipment items copied from the page, or [].",
    "- Ignore finance calculators and other vehicles mentioned on the page.",
    "",
    "ALREADY KNOWN: " + JSON.stringify(known),
    "",
    "PAGE TEXT:",
    pageLines.join("\n").slice(0, MAX_PAGE_CHARACTERS),
  ].join("\n");
}

function squash(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Accept a model answer only when the page itself contains it. This is what
 * stops a plausible-sounding invention from reaching a draft listing.
 */
export function isGroundedInPage(field: FieldName, value: string | number, pageText: string) {
  if (typeof value === "number") {
    const digits = pageText.replace(/(\d),(?=\d{3}\b)/g, "$1");
    if (field === "engine_cc" && value % 100 === 0 && new RegExp(`\\b${value / 1000}(\\.0)?\\s*l`, "i").test(pageText)) {
      return true;
    }
    return new RegExp(`(^|\\D)${value}(\\D|$)`).test(digits);
  }
  if (field === "condition") {
    const phrase = value === "new" ? /\b(brand )?new\b/i : value === "foreign_used" ? /foreign|import/i : /local|\bused\b/i;
    return phrase.test(pageText);
  }
  return squash(pageText).includes(squash(value));
}

/**
 * Layer 4: ask the model for whatever the deterministic layers left empty,
 * then keep only answers that can be found in the page text.
 */
export async function fillMissingWithAi(
  vehicle: ExtractedVehicle,
  pageLines: string[],
  generate: AiGenerate
): Promise<{ accepted: string[]; rejected: string[] }> {
  const missing = missingAiFields(vehicle);
  const wantsFeatures = vehicle.features.length === 0;
  if (missing.length === 0 && !wantsFeatures) return { accepted: [], rejected: [] };

  const result = await generate({
    prompt: buildAiPrompt(vehicle, pageLines, missing),
    maxTokens: 500,
    timeoutMs: 20000,
  });
  if (!result?.data || typeof result.data !== "object") return { accepted: [], rejected: [] };

  const pageText = pageLines.join("\n");
  const accepted: string[] = [];
  const rejected: string[] = [];

  for (const field of missing) {
    const normalized = normalizeField(field, result.data[field]);
    if (normalized === null) continue;
    if (field === "variant" && normalized === vehicle.fields.model?.value) continue;
    if (isGroundedInPage(field, normalized, pageText)) {
      vehicle.fields[field] = { value: normalized, source: "ai" };
      accepted.push(field);
    } else {
      rejected.push(`${field}=${normalized}`);
    }
  }

  if (wantsFeatures && Array.isArray(result.data.features)) {
    const features = result.data.features
      .filter((feature): feature is string => typeof feature === "string" && feature.trim().length > 1)
      .map((feature) => feature.trim())
      .filter((feature) => isGroundedInPage("description", feature, pageText));
    if (features.length) {
      vehicle.features = Array.from(new Set(features)).slice(0, 80);
      accepted.push("features");
    }
  }

  return { accepted, rejected };
}
