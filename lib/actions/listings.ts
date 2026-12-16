'use server'

import { normalizeLocationText } from "@/lib/location/normalize";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdminAction } from "@/lib/admin/guard";
import { revalidatePath } from "next/cache";
import {
    computeListingImageHashes,
    renderListingImageVariants,
    storeListingImageVariants,
} from "@/lib/server/listing-image-pipeline";
import { createConcurrencyLimit, mapWithConcurrency } from "@/lib/utils/concurrency";
import { buildListingTitle, emitNotificationEvent } from "@/lib/server/notifications";
import { buildListingDetailMetadata, getListingMetadataDetails } from "@/lib/utils/listing-details";
import { supportsListingImport, type ListingImportDetails } from "@/lib/utils/listing-import";
import {
    resolveOwnerListingSubmission,
    getCompletedListingSubmission,
    type OwnerListingCandidate,
} from "@/lib/utils/listing-submission";
import { getStorageObjectUrl } from "@/lib/utils/listings";
import {
    areListingImageUploadsFinalized,
    validateListingMediaUploadDescriptors,
    type ListingMediaUploadDescriptor,
    type ListingMediaUploadReference,
} from "@/lib/listing-media-upload";
import {
    createListingMediaUploadTicket,
    discardListingImageAssets,
    discardListingMediaUploads,
    getFinalListingMediaObjectKey,
    promoteListingMediaUpload,
    readListingMediaUpload,
} from "@/lib/server/listing-media-upload";
import { LISTING_STATUS_META, type ListingStatus } from "@/lib/constants/marketplace";
import { listingDraftSchema, listingImportDetailsSchema, listingSchema, listingPublicationSchema, type ListingDraftFormData, type ListingFormData } from "@/lib/validations/listing";
import { getActiveSubscriptionPriorityBySellerId } from "@/lib/data/listings";
import { getSalesAgentViewerContext } from "@/lib/data/sales-agent-permissions";
import { type SupabaseClient } from "@supabase/supabase-js";

export type CreateListingInput = {
    make: string;
    model: string;
    trim?: string;
    variant?: string;
    year: number;
    price: number;
    currency?: string;
    mileage?: number;
    description: string;
    features: string[]; // JSONB in DB
    condition: 'new' | 'locally_used' | 'foreign_used';
    body_type?: string;
    transmission?: string;
    fuel_type?: string;
    color?: string;
    seats?: number;
    doors?: number;
    drive_type?: string;
    details?: Record<string, string>;
    category?: "car" | "van" | "motorbike" | "truck" | "plant_construction" | "farm_agricultural";
    country?: string;
    county?: string;
    cityTown?: string;
    locationArea?: string;
    importDetails?: ListingImportDetails | null;
    availability?: "available" | "reserved" | "sold";
    negotiable?: boolean;
    tradeInAccepted?: boolean;
    documentNames?: string[];
    videoUrl?: string;
    sellerType?: "dealer" | "individual";
    useDealerAutoFill?: boolean;
    contactName?: string;
    phoneNumber?: string;
    whatsappEnabled?: boolean;
    whatsappNumber?: string;
    allowPhoneCalls?: boolean;
    hidePhoneNumber?: boolean;
    taxonomyCategory?: string;
    subcategory?: string;
    hours_used?: number;
    engineCapacity?: number;
    enginePowerBhp?: number;
    axleConfig?: string;
    gvmKg?: number;
    cabType?: string;
};

type UploadedListingDocument = {
    name: string;
    url: string;
    key: string;
    contentType: string;
    size: number;
};

const STRING_METADATA_FIELDS = [
    "category",
    "country",
    "county",
    "cityTown",
    "locationArea",
    "availability",
    "videoUrl",
    "sellerType",
    "contactName",
    "phoneNumber",
    "whatsappNumber",
    "taxonomyCategory",
    "subcategory",
    "axleConfig",
    "cabType",
] as const;
const NUMBER_METADATA_FIELDS = [
    "hours_used",
    "engineCapacity",
    "enginePowerBhp",
    "gvmKg",
] as const;
const BOOLEAN_METADATA_FIELDS = [
    "negotiable",
    "tradeInAccepted",
    "useDealerAutoFill",
    "whatsappEnabled",
    "allowPhoneCalls",
    "hidePhoneNumber",
] as const;

type AdminCapableRole = "admin" | "super_admin";
type EditableListingRecord = {
    id: string;
    seller_id: string;
    dealer_id: string | null;
    assigned_agent_id: string | null;
    status: ListingStatus;
    make: string;
    model: string;
    year: number;
    price?: number | null;
    condition?: string | null;
    metadata: Record<string, unknown> | null;
};

function toMetadataObject(metadata: unknown) {
    return metadata && typeof metadata === "object" && !Array.isArray(metadata)
        ? { ...(metadata as Record<string, unknown>) }
        : {};
}

async function getProfileRole(
    supabase: SupabaseClient,
    userId: string,
): Promise<AdminCapableRole | "buyer" | "seller" | "dealer" | "sales_agent" | "support" | null> {
    const { data } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", userId)
        .maybeSingle<{ role: AdminCapableRole | "buyer" | "seller" | "dealer" | "sales_agent" | "support" | null }>();

    return data?.role ?? null;
}

async function getEditableListingAccess(
    supabase: SupabaseClient,
    userId: string,
    listingId: string,
) {
    const { data: listing, error } = await supabase
        .from("listings")
        .select("id, seller_id, dealer_id, assigned_agent_id, status, make, model, year, price, condition, metadata")
        .eq("id", listingId)
        .maybeSingle<EditableListingRecord>();

    if (error || !listing) {
        return { error: error?.message || "Listing not found." } as const;
    }

    if (listing.seller_id === userId) {
        return { listing, canAdminister: false } as const;
    }

    const role = await getProfileRole(supabase, userId);
    if (role === "admin" || role === "super_admin") {
        return { listing, canAdminister: true } as const;
    }

    // Sales reps with scoped 'listings.manage' may edit their dealership's listings.
    const repContext = await getSalesAgentViewerContext();
    if (
        repContext &&
        repContext.permissions.includes("listings.manage") &&
        listing.seller_id === repContext.principalProfileId &&
        (repContext.listingsScope === "all" || listing.assigned_agent_id === repContext.id)
    ) {
        return { listing, canAdminister: false } as const;
    }

    return { error: "Listing not found or not editable." } as const;
}

function revalidateListingPaths(id: string) {
    revalidatePath("/admin/listings");
    revalidatePath("/admin/dashboard");
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/listings");
    revalidatePath(`/dashboard/listings/${id}/edit`);
    revalidatePath("/search");
    revalidatePath(`/vehicle/${id}`);
}

function formatListingStatusLabel(status: ListingStatus) {
    return LISTING_STATUS_META[status]?.label || status;
}

async function emitListingStatusNotification(input: {
    actorId: string;
    listing: EditableListingRecord;
    status: ListingStatus;
    reason?: string | null;
}) {
    if (!input.listing.seller_id) {
        return;
    }

    const title = buildListingTitle(input.listing);
    const statusLabel = formatListingStatusLabel(input.status);
    const reasonText = input.reason?.trim();

    const delivery = {
        recipientId: input.listing.seller_id,
        title: `${title} status updated`,
        body: reasonText
            ? `Your listing is now ${statusLabel}. Reason: ${reasonText}`
            : `Your listing is now ${statusLabel}.`,
        href: `/dashboard/listings/${input.listing.id}/edit`,
        metadata: { status: input.status, reason: reasonText || null },
    };
    const canQueueEmail = process.env.VERCEL_ENV === "production" || process.env.EMAIL_PROVIDER === "mailtrap";

    await emitNotificationEvent({
        eventType: "listing_status_changed",
        actorId: input.actorId,
        listingId: input.listing.id,
        payload: delivery.metadata,
        deliveries: [
            delivery,
            ...(canQueueEmail && (input.status === "active" || input.status === "rejected")
                ? [{ ...delivery, channel: "email" as const }]
                : []),
        ],
    });
}

async function emitListingUpdatedNotification(input: {
    actorId: string;
    listing: EditableListingRecord;
    summary: string;
}) {
    if (!input.listing.seller_id || input.listing.seller_id === input.actorId) {
        return;
    }

    const title = buildListingTitle(input.listing);

    await emitNotificationEvent({
        eventType: "listing_updated",
        actorId: input.actorId,
        listingId: input.listing.id,
        payload: {
            summary: input.summary,
        },
        deliveries: [
            {
                recipientId: input.listing.seller_id,
                title: `${title} was updated by admin`,
                body: input.summary,
                href: `/dashboard/listings/${input.listing.id}/edit`,
                metadata: {
                    summary: input.summary,
                },
            },
        ],
    });
}

function buildModerationMetadata(
    metadata: Record<string, unknown> | null,
    input: {
        nextStatus: ListingStatus;
        actorId: string;
        reason?: string | null;
    },
) {
    const nextMetadata = toMetadataObject(metadata);
    const trimmedReason = input.reason?.trim() || null;

    nextMetadata.last_status_change = input.nextStatus;
    nextMetadata.last_status_changed_at = new Date().toISOString();
    nextMetadata.last_status_changed_by = input.actorId;

    if (trimmedReason) {
        nextMetadata.status_change_reason = trimmedReason;
    } else {
        delete nextMetadata.status_change_reason;
    }

    if (input.nextStatus === "rejected" && trimmedReason) {
        nextMetadata.rejection_reason = trimmedReason;
    }

    return nextMetadata;
}

function applySupplementalListingMetadata(
    metadata: Record<string, unknown>,
    input: Partial<CreateListingInput>,
) {
    for (const field of STRING_METADATA_FIELDS) {
        const value = input[field];
        if (typeof value !== "string") {
            continue;
        }

        const normalized = field === "cityTown" || field === "locationArea" ? normalizeLocationText(value) : value.trim();
        if (normalized) {
            metadata[field] = normalized;
        } else {
            delete metadata[field];
        }
    }

    for (const field of BOOLEAN_METADATA_FIELDS) {
        const value = input[field];
        if (typeof value === "boolean") {
            metadata[field] = value;
        }
    }

    for (const field of NUMBER_METADATA_FIELDS) {
        const value = input[field];
        if (typeof value === "number" && Number.isFinite(value)) {
            metadata[field] = value;
        }
    }

    if (input.documentNames !== undefined) {
        const documentNames = Array.isArray(input.documentNames)
            ? input.documentNames
                .map((name) => (typeof name === "string" ? name.trim() : ""))
                .filter(Boolean)
            : [];

        if (documentNames.length > 0) {
            metadata.documentNames = documentNames;
        } else {
            delete metadata.documentNames;
        }
    }

    if (input.importDetails) {
        metadata.importDetails = input.importDetails;
    } else if (input.importDetails === null) {
        delete metadata.importDetails;
    }

    return metadata;
}

export async function createListing(input: ListingFormData, confirmedIds?: string[]) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };

    // Check if the user is a dealer and fetch their dealer record
    const { data: dealer } = await supabase
        .from('dealers')
        .select('id, status')
        .eq('profile_id', user.id)
        .maybeSingle();

    const dealerId = dealer?.id ?? null;
    const isVerifiedDealer = dealer?.status === 'APPROVED';

    const result = await insertListingInternal(supabase, user.id, input, dealerId, confirmedIds);
    if ('error' in result) return result;
    return { ...result, isVerifiedDealer };
}

// Similar stock can belong to different vehicles. Recheck on confirmation.
async function checkSimilarListings(
    supabase: SupabaseClient,
    userId: string,
    data: Pick<ListingFormData, "make" | "model" | "year" | "price">,
    dealerId: string | null,
    confirmedIds?: string[],
    ownDraftId?: string,
) {
    let query = supabase
        .from('listings')
        .select('id, price, status, trim:metadata->>trim')
        .eq('seller_id', userId)
        .eq('make', data.make)
        .eq('model', data.model)
        .eq('year', data.year)
        .neq('status', 'removed') // Ignore deleted listings
        .neq('status', 'sold');   // Ignore sold listings (they might be selling another one)
    if (ownDraftId) query = query.neq('id', ownDraftId);
    const { data: potentialDuplicates, error } = await query;

    if (error) {
        return { error: "Could not check your existing listings. Please try again." };
    }
    const decision = resolveOwnerListingSubmission(
        potentialDuplicates as OwnerListingCandidate[],
        data.price,
        dealerId,
        confirmedIds,
    );
    if (decision.action === "warn") {
        return {
            error: "These listings have the same make, model and year at a similar price. If this is the same vehicle, edit its listing instead.",
            matches: decision.matches,
            canConfirm: decision.canConfirm,
        };
    }
    return decision;
}

/** Save an unfinished listing to the account. Nothing is published. */
export async function saveListingDraft(listingId: string | null, input: ListingDraftFormData) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };

    const parsed = listingDraftSchema.safeParse(input);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the listing details and try again." };
    const { price, condition, importDetails, ...details } = parsed.data;
    const draftValues = {
        make: details.make,
        model: details.model,
        year: details.year,
        price,
        condition,
    };

    let id = listingId;
    if (id) {
        const access = await getEditableListingAccess(supabase, user.id, id);
        if ("error" in access) return { error: access.error };
        const { data: draft, error } = await supabase.from("listings").update(draftValues)
            .eq("id", id).eq("status", "draft").select("id").maybeSingle();
        if (error) return { error: error.message };
        if (!draft) return { error: "This listing is no longer a draft." };
    } else {
        const { data: dealer } = await supabase.from("dealers").select("id").eq("profile_id", user.id).maybeSingle();
        const { data: draft, error } = await supabase.from("listings").insert({
            ...draftValues,
            seller_id: user.id,
            dealer_id: dealer?.id ?? null,
            status: "draft",
            currency: details.currency,
        }).select("id").single();
        if (error || !draft) {
            console.error("Save listing draft error:", error);
            return { error: "We could not save this draft. Please try again." };
        }
        id = draft.id as string;
    }

    const result = await updateListing(id, {
        ...details,
        importDetails: importDetails && supportsListingImport(condition) ? importDetails : null,
    });
    // Return the id so a retry continues this draft instead of creating another.
    return result.error ? { error: result.error, id } : { success: true as const, id };
}

/** Apply the full listing rules to a saved draft before its media and submission. */
export async function completeListingDraft(listingId: string, input: ListingFormData, confirmedIds?: string[]) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };

    const parsed = listingSchema.safeParse(input);
    if (!parsed.success) return { error: parsed.error.flatten() };
    const access = await getEditableListingAccess(supabase, user.id, listingId);
    if ("error" in access) return { error: access.error };
    if (access.listing.status !== "draft") return { error: "This listing is no longer a draft." };

    const decision = await checkSimilarListings(
        supabase, access.listing.seller_id, parsed.data, access.listing.dealer_id, confirmedIds, listingId,
    );
    if ("error" in decision) return decision;
    const result = await updateListing(listingId, parsed.data);
    return result.error ? { error: result.error } : { success: true as const, data: { id: listingId } };
}

// Internal function to allow seeding/admin usage
export async function insertListingInternal(
    supabase: SupabaseClient,
    userId: string,
    input: ListingFormData,
    dealerId?: string | null,
    confirmedIds?: string[],
) {
    // 1. Validation
    const result = listingSchema.safeParse(input);
    if (!result.success) {
        return { error: result.error.flatten() };
    }
    const data = result.data;
    if (data.importDetails && !dealerId) {
        return { error: "Only registered dealers can list vehicles for import." };
    }
    const {
        trim,
        variant,
        details,
        seats,
        doors,
        drive_type,
        category,
        country,
        county,
        cityTown,
        locationArea,
        importDetails,
        availability,
        negotiable,
        tradeInAccepted,
        documentNames,
        videoUrl,
        sellerType,
        useDealerAutoFill,
        contactName,
        phoneNumber,
        whatsappEnabled,
        whatsappNumber,
        allowPhoneCalls,
        hidePhoneNumber,
        taxonomyCategory,
        subcategory,
        hours_used,
        engineCapacity,
        enginePowerBhp,
        axleConfig,
        gvmKg,
        cabType,
        ...listingValues
    } = data;
    const normalizedDetails = buildListingDetailMetadata({
        ...details,
        make: data.make,
        model: data.model,
        trim,
        variant,
        year: String(data.year),
        mileage: data.mileage != null ? String(data.mileage) : undefined,
        bodyType: data.body_type,
        transmission: data.transmission,
        fuelType: data.fuel_type,
        color: data.color,
        seats: seats != null ? String(seats) : undefined,
        doors: doors != null ? String(doors) : undefined,
        driveType: drive_type,
    });
    const vehicleReferenceMetadata = applySupplementalListingMetadata({
        ...(trim ? { trim } : {}),
        ...(variant ? { variant } : {}),
        ...(Object.keys(normalizedDetails).length > 0 ? { details: normalizedDetails } : {}),
    }, {
        category,
        country,
        county,
        cityTown,
        locationArea,
        importDetails,
        availability,
        negotiable,
        tradeInAccepted,
        documentNames,
        videoUrl,
        sellerType,
        useDealerAutoFill,
        contactName,
        phoneNumber,
        whatsappEnabled,
        whatsappNumber,
        allowPhoneCalls,
        hidePhoneNumber,
        taxonomyCategory,
        subcategory,
        hours_used,
        engineCapacity,
        enginePowerBhp,
        axleConfig,
        gvmKg,
        cabType,
    });
    const listingWriteValues = {
        dealer_id: dealerId ?? null,
        ...listingValues,
        seats: seats ?? null,
        doors: doors ?? null,
        drive_type: drive_type || null,
        metadata: Object.keys(vehicleReferenceMetadata).length > 0 ? vehicleReferenceMetadata : null,
        features: data.features,
    };

    const decision = await checkSimilarListings(supabase, userId, data, dealerId ?? null, confirmedIds);
    if ("error" in decision) return decision;

    if (decision.action === "resume") {
        const { data: resumedListing, error: resumeError } = await supabase
            .from('listings')
            .update({
                ...listingWriteValues,
                updated_at: new Date().toISOString(),
            })
            .eq('id', decision.draft.id)
            .eq('seller_id', userId)
            .eq('status', 'draft')
            .select()
            .single();
        if (resumeError) {
            console.error("Resume Listing Error:", resumeError);
            return { error: resumeError.message };
        }
        revalidatePath('/dashboard/listings');
        return { success: true, data: resumedListing, resumedExistingDraft: true };
    }

    // 3. Determine Initial Status
    // All listings start as 'draft' until images are uploaded and user publishes.
    const initialStatus = 'draft';

    // 4. Insert Listing
    const { data: listing, error } = await supabase
        .from('listings')
        .insert({
            seller_id: userId,
            status: initialStatus,
            ...listingWriteValues,
        })
        .select()
        .single();

    if (error) {
        console.error("Create Listing Error:", error);
        return { error: error.message };
    }

    revalidatePath('/dashboard/listings');
    return { success: true, data: listing };
}

export async function updateListing(id: string, input: Partial<CreateListingInput>) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };

    const access = await getEditableListingAccess(supabase, user.id, id);
    if ("error" in access) {
        return { error: access.error };
    }
    const existingListing = access.listing;
    // Partial edits remain supported; validate either commercial field when supplied.
    const publicationFields = listingPublicationSchema.partial().safeParse({
        ...(input.price !== undefined ? { price: input.price } : {}),
        ...(input.condition !== undefined ? { condition: input.condition } : {}),
    });
    if (!publicationFields.success) {
        return { error: publicationFields.error.issues[0]?.path[0] === "condition" ? "Select a valid condition." : "Price must be positive." };
    }
    input = { ...input, ...publicationFields.data };
    if (input.importDetails != null) {
        if (!existingListing.dealer_id) {
            return { error: "Only registered dealers can list vehicles for import." };
        }
        if (!supportsListingImport(input.condition ?? existingListing.condition)) {
            return { error: "Only brand-new or foreign-used vehicles can be listed for import." };
        }
        const parsed = listingImportDetailsSchema.safeParse(input.importDetails);
        if (!parsed.success) return { error: parsed.error.issues[0].message };
        input.importDetails = parsed.data;
    } else if (input.condition !== undefined && !supportsListingImport(input.condition)) {
        input.importDetails = null;
    }
    const writeSupabase = access.canAdminister ? createAdminClient() : supabase;

    const {
        trim,
        variant,
        details,
        seats,
        doors,
        drive_type,
        category,
        country,
        county,
        cityTown,
        locationArea,
        importDetails,
        availability,
        negotiable,
        tradeInAccepted,
        documentNames,
        videoUrl,
        sellerType,
        useDealerAutoFill,
        contactName,
        phoneNumber,
        whatsappEnabled,
        whatsappNumber,
        allowPhoneCalls,
        hidePhoneNumber,
        taxonomyCategory,
        subcategory,
        hours_used,
        engineCapacity,
        enginePowerBhp,
        axleConfig,
        gvmKg,
        cabType,
        ...listingValues
    } = input;

    const nextMetadata = {
        ...((existingListing.metadata && typeof existingListing.metadata === "object") ? existingListing.metadata : {}),
    } as Record<string, unknown>;
    const existingDetails = getListingMetadataDetails({ metadata: existingListing.metadata });

    if (trim === undefined) {
        // keep existing metadata
    } else if (trim) {
        nextMetadata.trim = trim;
    } else {
        delete nextMetadata.trim;
    }

    if (variant === undefined) {
        // keep existing metadata
    } else if (variant) {
        nextMetadata.variant = variant;
    } else {
        delete nextMetadata.variant;
    }

    if (details !== undefined || seats !== undefined || doors !== undefined || drive_type !== undefined) {
        const nextDetails = buildListingDetailMetadata({
            ...existingDetails,
            ...(details ?? {}),
            make: typeof input.make === "string" ? input.make : existingDetails.make,
            model: typeof input.model === "string" ? input.model : existingDetails.model,
            trim: trim === undefined ? existingDetails.trim : trim,
            variant: variant === undefined ? existingDetails.variant : variant,
            year:
                typeof input.year === "number"
                    ? String(input.year)
                    : existingDetails.year,
            mileage:
                typeof input.mileage === "number"
                    ? String(input.mileage)
                    : input.mileage === null
                        ? undefined
                        : existingDetails.mileage,
            bodyType:
                typeof input.body_type === "string"
                    ? input.body_type
                    : existingDetails.bodyType,
            transmission:
                typeof input.transmission === "string"
                    ? input.transmission
                    : existingDetails.transmission,
            fuelType:
                typeof input.fuel_type === "string"
                    ? input.fuel_type
                    : existingDetails.fuelType,
            color:
                typeof input.color === "string"
                    ? input.color
                    : existingDetails.color,
            seats:
                typeof seats === "number"
                    ? String(seats)
                    : existingDetails.seats,
            doors:
                typeof doors === "number"
                    ? String(doors)
                    : existingDetails.doors,
            driveType:
                typeof drive_type === "string"
                    ? drive_type
                    : existingDetails.driveType,
        });

        if (Object.keys(nextDetails).length > 0) {
            nextMetadata.details = nextDetails;
        } else {
            delete nextMetadata.details;
        }
    }

    applySupplementalListingMetadata(nextMetadata, {
        category,
        country,
        county,
        cityTown,
        locationArea,
        importDetails,
        availability,
        negotiable,
        tradeInAccepted,
        documentNames,
        videoUrl,
        sellerType,
        useDealerAutoFill,
        contactName,
        phoneNumber,
        whatsappEnabled,
        whatsappNumber,
        allowPhoneCalls,
        hidePhoneNumber,
        taxonomyCategory,
        subcategory,
        hours_used,
        engineCapacity,
        enginePowerBhp,
        axleConfig,
        gvmKg,
        cabType,
    });

    const { error } = await writeSupabase
        .from('listings')
        .update({
            ...listingValues,
            ...(seats !== undefined ? { seats: seats ?? null } : {}),
            ...(doors !== undefined ? { doors: doors ?? null } : {}),
            ...(drive_type !== undefined ? { drive_type: drive_type || null } : {}),
            metadata: Object.keys(nextMetadata).length > 0 ? nextMetadata : null,
            updated_at: new Date().toISOString()
        })
        .eq('id', id);

    if (error) {
        return { error: error.message };
    }

    revalidateListingPaths(id);
    if (access.canAdminister) {
        await emitListingUpdatedNotification({
            actorId: user.id,
            listing: existingListing,
            summary: "An admin updated the listing details on your behalf.",
        });
    }
    return { success: true };
}

export async function deleteListing(id: string) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };

    const adminSupabase = createAdminClient();

    const { error } = await adminSupabase
        .from('listings')
        .delete()
        .eq('id', id)
        .eq('seller_id', user.id);

    if (error) {
        return { error: error.message };
    }

    revalidatePath('/dashboard/listings');
    revalidatePath('/search');
    revalidatePath(`/vehicle/${id}`);
    return { success: true };
}

export async function updateOwnerListingStatus(
    id: string,
    status: "draft" | "reserved" | "sold" | "expired"
) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };

    const access = await getEditableListingAccess(supabase, user.id, id);
    if ("error" in access) {
        return { error: access.error };
    }

    const writeSupabase = access.canAdminister ? createAdminClient() : supabase;
    const { error } = await writeSupabase
        .from("listings")
        .update({ status, updated_at: new Date().toISOString() })
        .eq("id", id);

    if (error) {
        return { error: error.message };
    }

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/listings");
    revalidatePath("/search");
    revalidatePath(`/vehicle/${id}`);
    return { success: true };
}

export async function setListingFeatured(id: string, isFeatured: boolean) {
    const adminContext = await requireAdminAction();
    if ('error' in adminContext) return adminContext;

    const supabase = createAdminClient();

    const { error } = await supabase
        .from("listings")
        .update({ is_featured: isFeatured, updated_at: new Date().toISOString() })
        .eq("id", id);

    if (error) {
        return { error: error.message };
    }

    revalidatePath("/admin/listings");
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/listings");
    revalidatePath("/search");
    revalidatePath(`/vehicle/${id}`);
    return { success: true };
}

export async function updateAdminListingStatus(
    id: string,
    status: ListingStatus,
    options?: { reason?: string | null },
) {
    const adminContext = await requireAdminAction();
    if ('error' in adminContext) return adminContext;

    if (!(status in LISTING_STATUS_META)) {
        return { error: "Invalid listing status." };
    }

    const { user } = adminContext;
    const supabase = createAdminClient();
    const trimmedReason = String(options?.reason || "").trim();

    if ((status === "rejected" || status === "reserved") && !trimmedReason) {
        return { error: `A reason is required when marking a listing as ${status === "reserved" ? "on hold" : "rejected"}.` };
    }

    const { data: listing, error: listingError } = await supabase
        .from("listings")
        .select("id, seller_id, dealer_id, status, make, model, year, metadata")
        .eq("id", id)
        .maybeSingle<EditableListingRecord>();

    if (listingError || !listing) {
        return { error: listingError?.message || "Listing not found." };
    }

    const { error } = await supabase
        .from("listings")
        .update({
            status,
            metadata: buildModerationMetadata(listing.metadata, {
                nextStatus: status,
                actorId: user.id,
                reason: trimmedReason || null,
            }),
            updated_at: new Date().toISOString(),
        })
        .eq("id", id);

    if (error) {
        return { error: error.message };
    }

    revalidateListingPaths(id);
    await emitListingStatusNotification({
        actorId: user.id,
        listing,
        status,
        reason: trimmedReason || null,
    });
    return { success: true };
}

export async function deleteAdminListing(id: string) {
    const adminContext = await requireAdminAction();
    if ('error' in adminContext) return adminContext;

    const supabase = createAdminClient();

    const { error } = await supabase
        .from("listings")
        .delete()
        .eq("id", id);

    if (error) {
        return { error: error.message };
    }

    revalidatePath("/admin/listings");
    revalidatePath("/admin/dashboard");
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/listings");
    revalidatePath("/search");
    revalidatePath(`/vehicle/${id}`);
    return { success: true };
}

export async function duplicateOwnerListing(id: string) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };

    const { data: listing, error: listingError } = await supabase
        .from("listings")
        .select(`
            *,
            images:listing_images(r2_key, alt_text, image_order, image_hash, perceptual_hash, is_watermarked)
        `)
        .eq("id", id)
        .eq("seller_id", user.id)
        .maybeSingle();

    if (listingError || !listing) {
        return { error: listingError?.message || "Listing not found." };
    }

    const {
        id: _id,
        created_at: _createdAt,
        updated_at: _updatedAt,
        images,
        seller,
        dealer,
        status: _status,
        is_featured: _isFeatured,
        ...copyValues
    } = listing as Record<string, unknown> & {
        images?: Array<{
            r2_key: string;
            alt_text: string | null;
            image_order: number;
            image_hash?: string | null;
            perceptual_hash?: string | null;
            is_watermarked?: boolean | null;
        }>;
    };
    void _id;
    void _createdAt;
    void _updatedAt;
    void seller;
    void dealer;
    void _status;
    void _isFeatured;

    const { data: duplicate, error: duplicateError } = await supabase
        .from("listings")
        .insert({
            ...copyValues,
            seller_id: user.id,
            status: "draft",
            is_featured: false,
            updated_at: new Date().toISOString(),
        })
        .select("id")
        .single();

    if (duplicateError || !duplicate) {
        return { error: duplicateError?.message || "Unable to duplicate listing." };
    }

    const imageRows = (images ?? []).map((image) => ({
        listing_id: duplicate.id,
        r2_key: image.r2_key,
        alt_text: image.alt_text,
        image_order: image.image_order,
        image_hash: image.image_hash ?? null,
        perceptual_hash: image.perceptual_hash ?? null,
        is_watermarked: image.is_watermarked ?? true,
    }));

    if (imageRows.length > 0) {
        const { error: imageError } = await supabase
            .from("listing_images")
            .insert(imageRows);

        if (imageError) {
            return { error: imageError.message };
        }
    }

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/listings");
    return { success: true, id: duplicate.id as string };
}

// ─── Image Upload ────────────────────────────────────────────────────────────

// Overlaps R2 round trips across photos; Sharp work still runs one job at a time per request.
const LISTING_IMAGE_FINALIZE_CONCURRENCY = 3;

type PreparedListingImage = {
    key: string;
    hash: string;
    perceptualHash: string;
    altText: string | null;
    imageOrder: number;
};

type SellerImageHashes = {
    imageHashes: Set<string>;
};

async function getSellerImageHashes(
    supabase: SupabaseClient,
    listing: EditableListingRecord,
    listingId: string,
) {
    const duplicateCheck = await supabase
        .from('listing_images')
        .select('image_hash, listings!inner(seller_id, id)')
        .eq('listings.seller_id', listing.seller_id)
        .neq('listing_id', listingId);

    if (duplicateCheck.error) return { error: duplicateCheck.error.message };

    const duplicateRows = (duplicateCheck.data ?? []) as Array<{
        image_hash: string | null;
    }>;
    return {
        imageHashes: new Set(duplicateRows.flatMap((row) => row.image_hash ? [row.image_hash] : [])),
    } satisfies SellerImageHashes;
}

function getDuplicateListingImageError(
    sellerHashes: SellerImageHashes,
    fileName: string,
    hash: string,
) {
    // Perceptual similarity is not proof of reuse: different cars and interiors
    // can share a dHash. Only identical file bytes should block submission.
    return sellerHashes.imageHashes.has(hash)
        ? `Duplicate image detected for "${fileName}".`
        : null;
}

async function replaceListingImageRows(
    supabase: SupabaseClient,
    listingId: string,
    uploads: PreparedListingImage[],
) {
    const { error } = await supabase.rpc("replace_listing_gallery", {
        target_listing_id: listingId,
        images: uploads.map((upload) => ({
            r2_key: upload.key,
            alt_text: upload.altText,
            image_order: upload.imageOrder,
            image_hash: upload.hash,
            perceptual_hash: upload.perceptualHash,
        })),
    });
    return error?.message ?? null;
}

export async function prepareListingMediaUploads(
    listingId: string,
    descriptors: ListingMediaUploadDescriptor[],
) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };
    if (!listingId.trim()) return { error: "Listing id is required." };

    const access = await getEditableListingAccess(supabase, user.id, listingId);
    if ("error" in access) return { error: access.error };

    const validationError = validateListingMediaUploadDescriptors(descriptors);
    if (validationError) return { error: validationError };

    try {
        const uploads = await Promise.all(
            descriptors.map((descriptor) => createListingMediaUploadTicket(listingId, descriptor))
        );
        return { success: true, uploads };
    } catch (error) {
        console.error("Prepare listing media uploads error:", error);
        return { error: "Unable to prepare media uploads. Please try again." };
    }
}

export async function finalizeListingImageUploads(
    listingId: string,
    uploads: ListingMediaUploadReference[],
    altTextBase: string,
) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };
    if (!listingId.trim()) return { error: "Listing id is required." };

    const access = await getEditableListingAccess(supabase, user.id, listingId);
    if ("error" in access) return { error: access.error };
    const validationError = validateListingMediaUploadDescriptors(uploads);
    if (validationError) return { error: validationError };
    if (uploads.some((upload) => upload.kind !== "image")) {
        return { error: "Only listing images can be finalized here." };
    }
    if (uploads.length < 3) return { error: "At least three listing photos are required." };

    const writeSupabase = access.canAdminister ? createAdminClient() : supabase;
    const startedAt = Date.now();
    const [existingRowsResult, sellerHashes] = await Promise.all([
        writeSupabase
            .from("listing_images")
            .select("r2_key")
            .eq("listing_id", listingId),
        getSellerImageHashes(writeSupabase, access.listing, listingId),
    ]);
    if (existingRowsResult.error) return { error: existingRowsResult.error.message };

    const existingKeys = new Set(
        (existingRowsResult.data ?? []).map((row: { r2_key: string }) => row.r2_key)
    );
    const generatedKeys = new Set<string>();
    const runSharp = createConcurrencyLimit(1);
    let preparedUploads: PreparedListingImage[] = [];

    try {
        if ("error" in sellerHashes) throw new Error(sellerHashes.error);

        preparedUploads = await mapWithConcurrency(
            uploads,
            LISTING_IMAGE_FINALIZE_CONCURRENCY,
            async (upload, index) => {
                const bytes = await readListingMediaUpload(listingId, upload);
                const { hash, perceptualHash } = await runSharp(() => computeListingImageHashes(bytes));
                const duplicateError = getDuplicateListingImageError(
                    sellerHashes,
                    upload.name,
                    hash,
                );
                if (duplicateError) throw new Error(duplicateError);

                const finalKey = getFinalListingMediaObjectKey(listingId, upload);
                if (!existingKeys.has(finalKey)) generatedKeys.add(finalKey);
                const results = await Promise.allSettled([
                    promoteListingMediaUpload(listingId, upload),
                    runSharp(() => renderListingImageVariants(finalKey, bytes))
                        .then(storeListingImageVariants),
                ]);
                const failure = results.find((result) => result.status === "rejected");
                if (failure) throw failure.reason;

                return {
                    key: finalKey,
                    hash,
                    perceptualHash,
                    altText: altTextBase.trim() ? `${altTextBase.trim()} - Photo ${index + 1}` : null,
                    imageOrder: index,
                };
            },
        );

        const replaceError = await replaceListingImageRows(writeSupabase, listingId, preparedUploads);
        if (replaceError) throw new Error(replaceError);
        console.info(
            `Finalized ${preparedUploads.length} listing images for ${listingId} in ${Date.now() - startedAt}ms`
        );
    } catch (error) {
        console.error("Finalize listing image upload error:", error);
        const cleanupResults = await Promise.allSettled([
            discardListingMediaUploads(listingId, uploads),
            discardListingImageAssets(listingId, [...generatedKeys]),
        ]);
        cleanupResults.forEach((result) => {
            if (result.status === "rejected") {
                console.error("Discard incomplete listing image upload error:", result.reason);
            }
        });
        return {
            error: error instanceof Error
                ? error.message
                : "Unable to process listing photos. Please try again.",
        };
    }

    if (access.canAdminister) {
        await emitListingUpdatedNotification({
            actorId: user.id,
            listing: access.listing,
            summary: "An admin updated the listing photos on your behalf.",
        });
    }

    revalidateListingPaths(listingId);
    return { success: true, uploadedCount: preparedUploads.length };
}

export async function verifyListingImageUploadsFinalized(
    listingId: string,
    uploads: ListingMediaUploadReference[],
) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };
    if (!listingId.trim()) return { error: "Listing id is required." };

    const access = await getEditableListingAccess(supabase, user.id, listingId);
    if ("error" in access) return { error: access.error };
    const validationError = validateListingMediaUploadDescriptors(uploads);
    if (validationError) return { error: validationError };
    if (uploads.some((upload) => upload.kind !== "image")) {
        return { error: "Only listing images can be verified here." };
    }
    if (uploads.length < 3) return { error: "At least three listing photos are required." };

    const expectedKeys = uploads.map((upload) =>
        getFinalListingMediaObjectKey(listingId, upload)
    );
    const readSupabase = access.canAdminister ? createAdminClient() : supabase;
    const { data: rows, error } = await readSupabase
        .from("listing_images")
        .select("r2_key, image_order")
        .eq("listing_id", listingId);

    if (error) return { error: error.message };
    const finalizedRows = (rows ?? []) as Array<{ r2_key: string; image_order: number }>;
    const completed = areListingImageUploadsFinalized(expectedKeys, finalizedRows);

    return completed
        ? { success: true, uploadedCount: expectedKeys.length }
        : { error: "Listing image processing did not finish." };
}

export async function finalizeListingDocumentUploads(
    listingId: string,
    uploads: ListingMediaUploadReference[],
) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };
    if (!listingId.trim()) return { error: "Listing id is required." };

    const access = await getEditableListingAccess(supabase, user.id, listingId);
    if ("error" in access) return { error: access.error };
    const validationError = validateListingMediaUploadDescriptors(uploads);
    if (validationError) return { error: validationError };
    if (uploads.some((upload) => upload.kind !== "document")) {
        return { error: "Only listing documents can be finalized here." };
    }

    let finalizedUploads: ListingMediaUploadReference[];
    try {
        finalizedUploads = await Promise.all(
            uploads.map((upload) => promoteListingMediaUpload(listingId, upload))
        );
    } catch (error) {
        return { error: error instanceof Error ? error.message : "Unable to verify listing documents." };
    }

    const uploadedDocuments: UploadedListingDocument[] = finalizedUploads.map((upload) => ({
        name: upload.name,
        url: getStorageObjectUrl(upload.key),
        key: upload.key,
        contentType: upload.contentType,
        size: upload.size,
    }));
    if (uploadedDocuments.some((document) => !document.url.startsWith("http"))) {
        return { error: "Public asset URL configuration is missing." };
    }

    const existingMetadata = toMetadataObject(access.listing.metadata);
    const uploadedKeys = new Set(uploadedDocuments.map((document) => document.key));
    const existingDocuments = Array.isArray(existingMetadata.documents)
        ? existingMetadata.documents.filter((document) => {
            if (!document || typeof document !== "object") return false;
            const key = (document as Record<string, unknown>).key;
            return typeof key !== "string" || !uploadedKeys.has(key);
        })
        : [];
    const documents = [...existingDocuments, ...uploadedDocuments];
    const nextMetadata = {
        ...existingMetadata,
        documents,
        documentNames: documents
            .map((document) => {
                const name = (document as Record<string, unknown>).name;
                return typeof name === "string" ? name.trim() : "";
            })
            .filter(Boolean),
    };
    const writeSupabase = access.canAdminister ? createAdminClient() : supabase;
    const { error: updateError } = await writeSupabase
        .from("listings")
        .update({ metadata: nextMetadata, updated_at: new Date().toISOString() })
        .eq("id", listingId);
    if (updateError) return { error: updateError.message };

    revalidateListingPaths(listingId);
    return { success: true, documents: uploadedDocuments };
}

export async function finalizeListingVideoUpload(
    listingId: string,
    upload: ListingMediaUploadReference,
) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };
    if (!listingId.trim()) return { error: "Listing id is required." };

    const access = await getEditableListingAccess(supabase, user.id, listingId);
    if ("error" in access) return { error: access.error };
    const validationError = validateListingMediaUploadDescriptors([upload]);
    if (validationError) return { error: validationError };
    if (upload.kind !== "video") return { error: "Only a listing video can be finalized here." };

    let finalizedUpload: ListingMediaUploadReference;
    try {
        finalizedUpload = await promoteListingMediaUpload(listingId, upload);
    } catch (error) {
        return { error: error instanceof Error ? error.message : "Unable to verify the listing video." };
    }

    const videoUrl = getStorageObjectUrl(finalizedUpload.key);
    if (!videoUrl.startsWith("http")) return { error: "Public asset URL configuration is missing." };
    const nextMetadata = { ...toMetadataObject(access.listing.metadata), videoUrl };
    const writeSupabase = access.canAdminister ? createAdminClient() : supabase;
    const { error: updateError } = await writeSupabase
        .from("listings")
        .update({ metadata: nextMetadata, updated_at: new Date().toISOString() })
        .eq("id", listingId);
    if (updateError) return { error: updateError.message };

    revalidateListingPaths(listingId);
    return { success: true, videoUrl };
}

export async function reorderListingImages(formData: FormData) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };

    const listingId = formData.get("listingId");
    const rawOrderedImageKeys = formData.get("orderedImageKeys");

    if (typeof listingId !== "string" || !listingId.trim()) {
        return { error: "Listing id is required." };
    }

    if (typeof rawOrderedImageKeys !== "string" || !rawOrderedImageKeys.trim()) {
        return { error: "Image order is required." };
    }

    let orderedImageKeys: string[];
    try {
        const parsed = JSON.parse(rawOrderedImageKeys);
        if (!Array.isArray(parsed)) {
            return { error: "Image order is invalid." };
        }
        orderedImageKeys = parsed
            .map((value) => (typeof value === "string" ? value.trim() : ""))
            .filter(Boolean);
    } catch {
        return { error: "Image order is invalid." };
    }

    if (orderedImageKeys.length === 0) {
        return { error: "At least one listing image is required." };
    }

    const access = await getEditableListingAccess(supabase, user.id, listingId);
    if ("error" in access) {
        return { error: access.error };
    }

    let error: { message: string } | null = null;

    if (!access.canAdminister) {
        const rpcResult = await supabase.rpc("reorder_listing_images", {
            target_listing_id: listingId,
            ordered_r2_keys: orderedImageKeys,
        });
        error = rpcResult.error;
    } else {
        const adminSupabase = createAdminClient();
        for (const [index, key] of orderedImageKeys.entries()) {
            const updateResult = await adminSupabase
                .from("listing_images")
                .update({ image_order: index })
                .eq("listing_id", listingId)
                .eq("r2_key", key);

            if (updateResult.error) {
                error = updateResult.error;
                break;
            }
        }
    }

    if (error) {
        const missingFunction =
            error.message.includes("Could not find the function") ||
            error.message.includes("reorder_listing_images");

        return {
            error: missingFunction
                ? "Apply the latest Supabase migration before changing the listing cover from existing media."
                : error.message,
        };
    }

    revalidateListingPaths(listingId);

    if (access.canAdminister) {
        await emitListingUpdatedNotification({
            actorId: user.id,
            listing: access.listing,
            summary: "An admin reordered the listing gallery on your behalf.",
        });
    }

    return { success: true };
}

// ─── Status Transitions ──────────────────────────────────────────────────────

/**
 * Owner submits their draft listing for review.
 * Registered dealers publish immediately; business verification only controls the badge.
 * Everyone else goes to → pending for admin review.
 */
export async function submitListingForReview(listingId: string) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };

    // Resolve access (owner, admin, or a rep with scoped listings.manage)
    const access = await getEditableListingAccess(supabase, user.id, listingId);
    if ("error" in access) {
        console.error("Submit for Review Error:", access.error);
        return { error: access.error };
    }
    const listing = access.listing;
    const completedSubmission = getCompletedListingSubmission(listing.status);
    if (completedSubmission) {
        return completedSubmission;
    }
    if (listing.status !== "draft") {
        return { error: "Listing is not in draft status." };
    }
    const publicationFields = listingPublicationSchema.safeParse({
        price: listing.price,
        condition: listing.condition,
    });
    if (!publicationFields.success) {
        return { error: "Select a condition and enter a positive price before submitting this listing." };
    }
    if (!listing.make?.trim() || !listing.model?.trim() || !listing.year) {
        return { error: "Add the make, model and year before submitting this listing." };
    }
    const writeSupabase = access.canAdminister ? createAdminClient() : supabase;

    const { count: imageCount, error: imageCountError } = await supabase
        .from('listing_images')
        .select('id', { count: 'exact', head: true })
        .eq('listing_id', listingId);

    if (imageCountError) {
        return { error: imageCountError.message };
    }

    if ((imageCount ?? 0) < 3) {
        return { error: "Minimum 3 listing images are required before submission." };
    }

    // Verify the dealership belongs to the seller; verification status does not gate publication.
    let autoApproved = false;
    if (listing.dealer_id) {
        const { data: dealer, error: dealerError } = await supabase
            .from('dealers')
            .select('id')
            .eq('id', listing.dealer_id)
            .eq('profile_id', listing.seller_id)
            .maybeSingle();

        if (dealerError) return { error: dealerError.message };
        if (dealer) {
            autoApproved = true;
        }
    }

    const newStatus = autoApproved ? 'active' : 'pending';
    const priorityBySellerId = await getActiveSubscriptionPriorityBySellerId([listing.seller_id]);
    const shouldFeatureFromSubscription = (priorityBySellerId.get(listing.seller_id) ?? 0) > 0;
    const submissionUpdate: {
        status: ListingStatus;
        is_featured?: boolean;
        updated_at: string;
    } = {
        status: newStatus,
        updated_at: new Date().toISOString(),
    };

    if (shouldFeatureFromSubscription) {
        submissionUpdate.is_featured = true;
    }

    const { data: updatedListing, error } = await writeSupabase
        .from('listings')
        .update(submissionUpdate)
        .eq('id', listingId)
        .eq('status', 'draft')
        .select('status')
        .maybeSingle<{ status: ListingStatus }>();

    if (error) {
        console.error("Submit for Review Error:", error);
        return { error: error.message };
    }

    if (!updatedListing) {
        const { data: currentListing, error: currentListingError } = await writeSupabase
            .from('listings')
            .select('status')
            .eq('id', listingId)
            .maybeSingle<{ status: ListingStatus }>();

        if (currentListingError) {
            console.error("Submit for Review Status Check Error:", currentListingError);
            return { error: currentListingError.message };
        }

        const concurrentSubmission = currentListing
            ? getCompletedListingSubmission(currentListing.status)
            : null;
        if (concurrentSubmission) {
            return concurrentSubmission;
        }

        return { error: "The listing status changed before it could be submitted. Please try again." };
    }

    revalidatePath('/dashboard/listings');
    if (autoApproved) {
        revalidatePath('/search');
    }
    return { success: true, autoApproved };
}

/**
 * Admin approves a pending listing → active.
 */
export async function approveListing(listingId: string) {
    const adminContext = await requireAdminAction();
    if ('error' in adminContext) return adminContext;

    const { user } = adminContext;
    const supabase = createAdminClient();
    const { data: listing, error: listingError } = await supabase
        .from('listings')
        .select('id, seller_id, dealer_id, status, make, model, year, metadata')
        .eq('id', listingId)
        .eq('status', 'pending')
        .maybeSingle<EditableListingRecord>();

    if (listingError || !listing) {
        return { error: listingError?.message || "Listing not found." };
    }

    const { error } = await supabase
        .from('listings')
        .update({
            status: 'active',
            metadata: buildModerationMetadata(listing.metadata, {
                nextStatus: 'active',
                actorId: user.id,
            }),
            updated_at: new Date().toISOString(),
        })
        .eq('id', listingId)
        .eq('status', 'pending');

    if (error) {
        console.error("Approve Listing Error:", error);
        return { error: error.message };
    }

    revalidateListingPaths(listingId);
    await emitListingStatusNotification({
        actorId: user.id,
        listing,
        status: 'active',
    });
    return { success: true };
}

/**
 * Admin rejects a pending listing.
 * Optional reason stored in metadata JSONB.
 */
export async function rejectListing(listingId: string, reason?: string) {
    const adminContext = await requireAdminAction();
    if ('error' in adminContext) return adminContext;

    const { user } = adminContext;
    const supabase = createAdminClient();
    const trimmedReason = reason?.trim();
    if (!trimmedReason) {
        return { error: "A rejection reason is required." };
    }

    const { data: listing, error: listingError } = await supabase
        .from('listings')
        .select('id, seller_id, dealer_id, status, make, model, year, metadata')
        .eq('id', listingId)
        .eq('status', 'pending')
        .maybeSingle<EditableListingRecord>();

    if (listingError || !listing) {
        return { error: listingError?.message || "Listing not found." };
    }

    const { error } = await supabase
        .from('listings')
        .update({
            status: 'rejected',
            metadata: buildModerationMetadata(listing.metadata, {
                nextStatus: 'rejected',
                actorId: user.id,
                reason: trimmedReason,
            }),
            updated_at: new Date().toISOString(),
        })
        .eq('id', listingId)
        .eq('status', 'pending');

    if (error) {
        console.error("Reject Listing Error:", error);
        return { error: error.message };
    }

    revalidateListingPaths(listingId);
    await emitListingStatusNotification({
        actorId: user.id,
        listing,
        status: 'rejected',
        reason: trimmedReason,
    });
    return { success: true };
}

// ─── Fetchers ────────────────────────────────────────────────────────────────

/**
 * Admin: fetch all pending listings with images and seller info.
 */
export async function getPendingListings() {
    const adminContext = await requireAdminAction();
    if ('error' in adminContext) {
        return { error: adminContext.error, data: [] };
    }

    const supabase = createAdminClient();

    const { data, error } = await supabase
        .from('listings')
        .select(`
            *,
            images:listing_images(id, r2_key, alt_text, image_order, image_hash, perceptual_hash),
            seller:profiles!seller_id(id, full_name, avatar_url, email)
        `)
        .eq('status', 'pending')
        .order('created_at', { ascending: true });

    if (error) {
        console.error("Get Pending Listings Error:", error);
        return { error: error.message, data: [] };
    }

    return { data: data || [] };
}

/**
 * Seller: fetch all their own listings with images.
 */
export async function getMyListings() {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized", data: [] };

    // Sales reps see the dealership's listings they're permitted to manage
    // (scoped to their assignments when listings_scope = 'assigned').
    const repContext = await getSalesAgentViewerContext();

    let query = supabase
        .from('listings')
        .select(`
            *,
            images:listing_images(id, r2_key, alt_text, image_order),
            seller:public_profiles(id, full_name, avatar_url),
            dealer:dealers(status, id, name, logo_url, city, mobile, whatsapp, email, address, about_text)
        `)
        .order('created_at', { ascending: false });

    if (repContext) {
        if (!repContext.permissions.includes("listings.manage")) {
            return { data: [] };
        }
        query = query.eq('seller_id', repContext.principalProfileId);
        if (repContext.listingsScope === 'assigned') {
            query = query.eq('assigned_agent_id', repContext.id);
        }
    } else {
        const { data: dealer } = await supabase
            .from('dealers')
            .select('id')
            .eq('profile_id', user.id)
            .maybeSingle<{ id: string }>();

        query = dealer?.id
            ? query.or(`seller_id.eq.${user.id},dealer_id.eq.${dealer.id}`)
            : query.eq('seller_id', user.id);
    }

    const { data, error } = await query;

    if (error) {
        console.error("Get My Listings Error:", error);
        return { error: error.message, data: [] };
    }

    return { data: data || [] };
}

export async function getMyListingById(id: string) {
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { error: "Unauthorized" };

    const { data, error } = await supabase
        .from('listings')
        .select(`
            *,
            images:listing_images(id, r2_key, alt_text, image_order, image_hash, perceptual_hash),
            seller:profiles!seller_id(id, full_name, avatar_url, email),
            dealer:dealers(status, id, name, logo_url, city, mobile, whatsapp, email, address, about_text)
        `)
        .eq('id', id)
        .eq('seller_id', user.id)
        .single();

    if (error) {
        return { error: error.message };
    }

    return { data };
}

export async function getAdminListingById(id: string) {
    const adminContext = await requireAdminAction();
    if ('error' in adminContext) return { error: adminContext.error };

    const supabase = createAdminClient();
    const { data, error } = await supabase
        .from('listings')
        .select(`
            *,
            images:listing_images(id, r2_key, alt_text, image_order, image_hash, perceptual_hash),
            seller:profiles!seller_id(id, full_name, avatar_url, email),
            dealer:dealers(status, id, name, logo_url, city, mobile, whatsapp, email, address, about_text)
        `)
        .eq('id', id)
        .single();

    if (error) {
        return { error: error.message };
    }

    return { data };
}
