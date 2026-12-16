import { normalizeLocationText } from "@/lib/location/normalize";

import { z } from "zod";
import { isImportCountry, supportsListingImport } from "@/lib/utils/listing-import";
import { normalizePhoneInput, PHONE_REGEX } from "@/lib/utils/phone";

const LISTING_CONDITIONS = ["new", "locally_used", "foreign_used"] as const;
const LISTING_CATEGORIES = [
  "car",
  "van",
  "motorbike",
  "truck",
  "plant_construction",
  "farm_agricultural",
] as const;
const LISTING_AVAILABILITY = ["available", "reserved", "sold"] as const;
const LISTING_SELLER_TYPES = ["dealer", "individual"] as const;

const normalizeCondition = (value: unknown) => {
  if (typeof value !== "string") return value;
  if (value === "used") return "locally_used";
  return value;
};

const normalizePhoneValue = (value: unknown) => {
  if (typeof value !== "string") return value;
  return normalizePhoneInput(value);
};

const phoneSchema = z.preprocess(
  normalizePhoneValue,
  z
    .string()
    .trim()
    .refine(
      (value) => value.length === 0 || PHONE_REGEX.test(value),
      "Enter a valid phone number."
    )
    .optional()
);

export const listingPublicationSchema = z.object({
  price: z.coerce.number().positive("Price must be positive"),
  condition: z.preprocess(normalizeCondition, z.enum(LISTING_CONDITIONS)),
});

export const listingImportDetailsSchema = z.object({
  country: z.string().trim().refine(isImportCountry, "Enter a country outside Kenya."),
  priceIncludesTax: z.boolean({ error: "Select whether the price includes tax." }),
});

export const listingSchema = z.object({
  make: z.string().trim().min(2, "Make must be at least 2 characters"),
  model: z.string().trim().min(1, "Model is required"),
  trim: z.string().trim().optional(),
  variant: z.string().trim().optional(),
  year: z.coerce.number().int().min(1900).max(new Date().getFullYear() + 1),
  price: listingPublicationSchema.shape.price,
  currency: z.literal("KES").default("KES"),
  mileage: z.coerce.number().min(0, "Mileage cannot be negative").optional(),
  condition: listingPublicationSchema.shape.condition,
  description: z
    .string()
    .trim()
    .min(20, "Description must be at least 20 characters.")
    .max(800, "Description cannot exceed 800 characters."),
  features: z
    .array(z.string().trim().min(1))
    .min(1, "Select at least one feature")
    .max(200, "Too many features selected"),
  body_type: z.string().trim().optional(),
  transmission: z.string().trim().optional(),
  fuel_type: z.string().trim().optional(),
  color: z.string().trim().optional(),
  seats: z.coerce.number().int().min(1).max(100).optional(),
  doors: z.coerce.number().int().min(1).max(10).optional(),
  drive_type: z.string().trim().optional(),
  details: z.record(z.string(), z.string().trim()).optional(),
  // Stakeholder taxonomy metadata (non-car categories). Persisted top-level in
  // listings.metadata so search filters (metadata.taxonomyCategory etc.) match.
  taxonomyCategory: z.string().trim().optional(),
  subcategory: z.string().trim().optional(),
  hours_used: z.coerce.number().min(0).optional(),
  engineCapacity: z.coerce.number().positive().optional(),
  enginePowerBhp: z.coerce.number().positive().optional(),
  axleConfig: z.string().trim().optional(),
  gvmKg: z.coerce.number().positive().optional(),
  cabType: z.string().trim().optional(),
  category: z.enum(LISTING_CATEGORIES).optional(),
  country: z.string().trim().optional(),
  county: z.string().trim().optional(),
  cityTown: z.string().transform(normalizeLocationText).optional(),
  locationArea: z.string().transform(normalizeLocationText).optional(),
  importDetails: listingImportDetailsSchema.nullish(),
  availability: z.enum(LISTING_AVAILABILITY).optional(),
  negotiable: z.boolean().optional(),
  tradeInAccepted: z.boolean().optional(),
  documentNames: z.array(z.string().trim().min(1)).max(20).optional(),
  videoUrl: z.string().trim().url("Enter a valid video URL.").optional().or(z.literal("")),
  sellerType: z.enum(LISTING_SELLER_TYPES).optional(),
  useDealerAutoFill: z.boolean().optional(),
  contactName: z.string().trim().optional(),
  phoneNumber: phoneSchema,
  whatsappEnabled: z.boolean().optional(),
  whatsappNumber: phoneSchema,
  allowPhoneCalls: z.boolean().optional(),
  hidePhoneNumber: z.boolean().optional(),
}).superRefine((data, ctx) => {
  if (data.importDetails && !supportsListingImport(data.condition)) {
    ctx.addIssue({
      code: "custom",
      path: ["importDetails"],
      message: "Only brand-new or foreign-used vehicles can be listed for import.",
    });
  }
  if (data.whatsappEnabled && !data.whatsappNumber) {
    ctx.addIssue({
      code: "custom",
      path: ["whatsappNumber"],
      message: "WhatsApp number is required when WhatsApp is enabled.",
    });
  }
});

export type ListingFormData = z.infer<typeof listingSchema>;

/** An unfinished listing. Year 0 and price 0 mean "not entered yet". */
export const listingDraftSchema = z.object({
  ...listingSchema.shape,
  make: z.string().trim().max(100),
  model: z.string().trim().max(100),
  year: z.union([z.literal(0), listingSchema.shape.year]),
  price: z.number().min(0),
  condition: z.enum(LISTING_CONDITIONS).nullable(),
  description: z.string().trim().max(800, "Description cannot exceed 800 characters."),
  features: z.array(z.string().trim().min(1)).max(200, "Too many features selected"),
  category: z.enum(LISTING_CATEGORIES),
  videoUrl: z.string().trim().optional(),
  phoneNumber: z.string().trim().optional(),
  whatsappNumber: z.string().trim().optional(),
});

export type ListingDraftFormData = z.infer<typeof listingDraftSchema>;
