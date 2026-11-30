import type { Listing } from "@/lib/types/listing";

export const IMPORT_COUNTRIES = ["Japan", "UK", "South Africa", "Thailand", "Australia", "Singapore"];
export const OTHER_IMPORT_COUNTRY = "other";
export const MAX_IMPORT_COUNTRY_LENGTH = 80;

export type ListingImportDetails = {
  country: string;
  priceIncludesTax: boolean;
};

export function supportsListingImport(condition: string | null | undefined) {
  return condition === "new" || condition === "foreign_used";
}

export function isImportCountry(value: string) {
  const country = value.trim();
  return country.length >= 2 && country.length <= MAX_IMPORT_COUNTRY_LENGTH &&
    /\p{L}/u.test(country) && !["kenya", OTHER_IMPORT_COUNTRY].includes(country.toLowerCase());
}

export function getListingImportDetails({ metadata }: Pick<Listing, "metadata">): ListingImportDetails | null {
  const details = metadata?.importDetails;
  if (!details || typeof details !== "object") return null;
  const { country, priceIncludesTax } = details as Partial<ListingImportDetails>;
  return typeof country === "string" && isImportCountry(country) && typeof priceIncludesTax === "boolean"
    ? { country: country.trim(), priceIncludesTax }
    : null;
}

export function getImportTaxLabel(priceIncludesTax: boolean) {
  return priceIncludesTax ? "Tax included" : "Tax excluded";
}
