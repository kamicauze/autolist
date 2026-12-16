"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { readDealerImportRun, type DealerImportRun } from "@/lib/data/dealer-import-runs";
import { dealerImportSession } from "@/lib/data/dealer-import-session";
import { getDealerImportWebsite } from "@/lib/data/dealer-import-website";
import {
  csvReviewVehicles, MAX_SOURCE_PHOTOS, PILOT_WEBSITES, SOURCE_PHOTO_BATCH, toReviewVehicle,
} from "@/lib/import/inventory-review";
import { MAX_CSV_BYTES, MAX_IMPORT_ROWS, readCsv } from "@/lib/import/inventory-csv";
import { fetchSourcePhoto } from "@/lib/import/source-photos";
import { createPoliteFetcher, discoverCarPages, readCarPage } from "@/lib/import/website-reader/read-site";
import { isPublicWebUrl } from "@/lib/import/website-reader/safe-url";
import type { ListingMediaUploadReference } from "@/lib/listing-media-upload";
import { storeListingMediaUpload } from "@/lib/server/listing-media-upload";
import { createAdminClient } from "@/lib/supabase/admin";
import { listSocialImportPosts, metaId, socialImportNames, socialImportProvider, socialPostToReview } from "@/lib/import/meta-inventory";
import { getMetaImportConfig, readMetaImportCookie } from "@/lib/import/meta-import-session";
import { GLOBAL_CAR_FEATURE_MASTER } from "@/lib/constants/marketplace";

const importPath = "/dashboard/listings/import";
const uuid = z.uuid();
const featureIds = new Set(GLOBAL_CAR_FEATURE_MASTER.map(({ id }) => id));
const draftValues = z.object({
  make: z.string().trim().min(2).max(100),
  model: z.string().trim().min(1).max(100),
  year: z.coerce.number().int().min(1900).max(new Date().getFullYear() + 1),
  price: z.coerce.number().positive().max(1_000_000_000),
  mileage: z.coerce.number().int().nonnegative().max(10_000_000).nullable(),
  condition: z.enum(["new", "locally_used", "foreign_used"]).nullable(),
  description: z.string().trim().max(800),
  fuel: z.string().trim().max(80),
  transmission: z.string().trim().max(80),
  features: z.array(z.string().refine((id) => featureIds.has(id))).max(100),
});

export type ImportActionState = { error: string | null; savedListingId?: string };

function websiteFetcher(host: string) {
  return createPoliteFetcher({
    timeoutMs: 5500,
    isAllowedUrl: async (candidate) => {
      const url = new URL(candidate);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password &&
        url.hostname.replace(/^www\./, "") === host && await isPublicWebUrl(candidate);
    },
  });
}

async function matchPreviouslyImported(dealerId: string, source: string, rows: DealerImportRun["rows"]) {
  const stockKeys = [...new Set(rows.filter((row) => row.stockId && row.outcome !== "set_aside" &&
    row.outcome !== "duplicate").map((row) => row.stockId.trim().toLowerCase()))];
  if (!stockKeys.length) return rows;
  const { data, error } = await createAdminClient().from("dealer_import_listing_links")
    .select("stock_key, listing_id").eq("dealer_id", dealerId).eq("source", source).in("stock_key", stockKeys);
  if (error) throw new Error("Could not load previous import matches.");
  const known = new Map((data ?? []).map((link) => [link.stock_key, link.listing_id]));
  return rows.map((row) => {
    const listingId = known.get(row.stockId.trim().toLowerCase());
    return listingId && row.outcome !== "set_aside" && row.outcome !== "duplicate"
      ? { ...row, listingId, outcome: "linked" as const } : row;
  });
}

async function openRun(row: {
  dealer_id: string;
  initiated_by: string;
  source: DealerImportRun["source"];
  source_label: string;
  state: "reading" | "ready" | "partial";
  candidates?: string[];
  rows?: DealerImportRun["rows"];
  finished_at?: string;
}): Promise<ImportActionState> {
  const { data, error } = await createAdminClient().from("dealer_import_runs").insert(row).select("id").single();
  if (error || !data) {
    console.error("Could not store inventory import", error?.code);
    return { error: "We could not save this import. Try again." };
  }
  redirect(`${importPath}?run=${data.id}`);
}

export async function beginWebsiteImport(): Promise<ImportActionState> {
  const account = await dealerImportSession();
  if (!account) return { error: "Sign in as a dealership to import vehicles." };
  const website = await getDealerImportWebsite(account.supabase, account.userId);
  if (!website) return { error: "Add your dealership’s website to your profile first." };
  const host = new URL(website).hostname.replace(/^www\./, "");
  if (!PILOT_WEBSITES.includes(host)) {
    return { error: "Setup needed. Website preview currently supports Urban Drive and Lanchester Motors. You can upload a CSV in the meantime." };
  }
  const discovery = await discoverCarPages({ siteUrl: website, fetcher: websiteFetcher(host) });
  if (!discovery.candidates.length) return { error: "We could not find any vehicle pages on your website. Try again or upload a CSV." };
  return openRun({
    dealer_id: account.dealerId,
    initiated_by: account.userId,
    source: "website",
    source_label: host,
    state: "reading",
    candidates: discovery.candidates.slice(0, MAX_IMPORT_ROWS),
  });
}

export async function beginCsvImport(_previous: ImportActionState, form: FormData): Promise<ImportActionState> {
  const account = await dealerImportSession();
  if (!account) return { error: "Sign in as a dealership to import vehicles." };
  const file = form.get("csv");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".csv") || file.size > MAX_CSV_BYTES || !file.size) {
    return { error: "Select a CSV file up to 500 KB." };
  }
  let rows: DealerImportRun["rows"];
  try {
    const decoded: unknown = JSON.parse(String(form.get("columns") ?? "{}"));
    const columns = z.record(z.string(), z.number().int().min(0).max(1000)).parse(decoded);
    rows = await matchPreviouslyImported(account.dealerId, "csv", csvReviewVehicles(readCsv(await file.text()), columns));
  } catch (error) {
    return { error: error instanceof z.ZodError ? "Check the CSV column mapping." : (error as Error).message };
  }
  return openRun({
    dealer_id: account.dealerId,
    initiated_by: account.userId,
    source: "csv",
    source_label: file.name.slice(0, 160),
    state: "ready",
    rows,
    finished_at: new Date().toISOString(),
  });
}

export async function beginSocialImport(
  input: string, _previous: ImportActionState, form: FormData,
): Promise<ImportActionState> {
  const provider = socialImportProvider.safeParse(input);
  const config = provider.success ? getMetaImportConfig(provider.data) : null;
  if (!config) return { error: "This import source is unavailable." };
  const account = await dealerImportSession();
  if (!account) return { error: "Sign in as a dealership to import vehicles." };
  const token = await readMetaImportCookie(config, {
    purpose: "token", provider: config.provider, userId: account.userId, dealerId: account.dealerId,
  });
  if (!token) return { error: "Reconnect your account to import posts." };
  const selected = z.array(metaId).min(1).max(25).safeParse(form.getAll("posts"));
  if (!selected.success) return { error: "Select at least one post to review." };
  const page = metaId.safeParse(form.get("page"));
  let rows: DealerImportRun["rows"];
  try {
    const posts = await listSocialImportPosts(config, token, page.data);
    const selectedIds = new Set(selected.data);
    const matching = new Map(posts.filter(({ id }) => selectedIds.has(id)).map((post) => [post.id, post]));
    if (matching.size !== selectedIds.size) {
      return { error: "Some selected posts are unavailable. Reload the posts and select them again." };
    }
    rows = await matchPreviouslyImported(account.dealerId, config.provider, [...matching.values()].map(socialPostToReview));
  } catch {
    return { error: "We could not load the selected posts. Try again or reconnect your account." };
  }
  return openRun({
    dealer_id: account.dealerId,
    initiated_by: account.userId,
    source: config.provider,
    source_label: socialImportNames[config.provider],
    state: "ready",
    rows,
    finished_at: new Date().toISOString(),
  });
}

export async function advanceWebsiteImport(runId: string) {
  const account = await dealerImportSession();
  if (!account || !uuid.safeParse(runId).success) return { error: "Import not found." };
  const { data: run } = await readDealerImportRun(account.supabase, account.dealerId, runId);
  if (!run || run.source !== "website" || !PILOT_WEBSITES.includes(run.source_label)) {
    return { error: "Import not found." };
  }
  if (run.state !== "reading") return { done: true, count: run.rows.length };

  const fetcher = websiteFetcher(run.source_label);
  const rows = [...run.rows];
  const seen = new Set(rows.filter((row) => row.outcome !== "set_aside").map((row) => row.stockId.toLowerCase()));
  for (const url of run.candidates.slice(rows.length, rows.length + 5)) {
    const row = toReviewVehicle(await readCarPage(fetcher, url));
    const stock = row.stockId.toLowerCase();
    if (row.outcome !== "set_aside") {
      if (stock && seen.has(stock)) {
        row.outcome = "duplicate";
        row.notes.push("This vehicle appears on another page in the same run.");
      }
      if (stock) seen.add(stock);
    }
    rows.push(row);
  }

  const done = rows.length === run.candidates.length;
  const partial = rows.some((row) => row.notes.some((note) => note.startsWith("Could not read")));
  const { data, error } = await createAdminClient().from("dealer_import_runs")
    .update({
      rows: done ? await matchPreviouslyImported(account.dealerId, run.source_label, rows) : rows,
      revision: run.revision + 1,
      ...(done ? { state: partial ? "partial" : "ready", finished_at: new Date().toISOString() } : {}),
    }).eq("id", run.id).eq("dealer_id", account.dealerId).eq("revision", run.revision).select("id").maybeSingle();
  if (error) return { error: "We could not save the scan progress. Resume to try again." };
  if (!data) {
    const latest = await readDealerImportRun(account.supabase, account.dealerId, runId);
    if (!latest.data) return { error: "We could not reload this import." };
    return { done: latest.data.state !== "reading", count: latest.data.rows.length };
  }
  if (done) revalidatePath(importPath);
  return { done, count: rows.length };
}

export async function saveImportedDraft(
  runId: string, rowKey: string, _previous: ImportActionState, form: FormData
): Promise<ImportActionState> {
  const account = await dealerImportSession();
  if (!account || !uuid.safeParse(runId).success) return { error: "Import not found." };
  const { data: run } = await readDealerImportRun(account.supabase, account.dealerId, runId);
  const row = run?.rows.find((item) => item.key === rowKey);
  if (!run || !row || run.state === "reading" || row.outcome === "set_aside" || row.outcome === "duplicate") {
    return { error: "This vehicle is not available for review." };
  }
  if (form.get("decision") === "skip" && !row.listingId) {
    const { data, error } = await createAdminClient().from("dealer_import_runs").update({
      rows: run.rows.map((item) => item.key === rowKey
        ? { ...item, outcome: "set_aside" as const, notes: [...item.notes, "Skipped during dealer review."] }
        : item),
      revision: run.revision + 1,
    }).eq("id", runId).eq("dealer_id", account.dealerId).eq("revision", run.revision).select("id").maybeSingle();
    if (error || !data) return { error: "Could not save the skip. Reload the import and try again." };
    revalidatePath(importPath);
    redirect(`${importPath}?run=${runId}`);
  }
  const existing = uuid.safeParse(form.get("linkListing"));
  const values = existing.success ? null : draftValues.safeParse({
    make: form.get("make"),
    model: form.get("model"),
    year: form.get("year"),
    price: form.get("price"),
    mileage: form.get("mileage") || null,
    condition: form.get("condition") || null,
    description: form.get("description"),
    fuel: form.get("fuel"),
    transmission: form.get("transmission"),
    features: form.getAll("features"),
  });
  if (values && !values.success) return { error: "Enter a valid make, model, year and asking price. Check the other fields and try again." };
  const { data, error } = await createAdminClient().rpc("save_dealer_import_listing", {
    p_run: runId,
    p_dealer: account.dealerId,
    p_actor: account.userId,
    p_row_key: rowKey,
    p_values: values?.data ?? {},
    p_existing: existing.success ? existing.data : null,
  });
  if (error || !data) {
    console.error("Could not save import draft", error?.code);
    return { error: error?.message === "Review the matching Autolist listing before importing."
      ? error.message : "We could not save this draft. Check its stock ID and try again." };
  }
  revalidatePath(importPath);
  // The review page copies the photos next, then opens the editor.
  if (!existing.success && row.photos.length) return { error: null, savedListingId: data };
  redirect(`/dashboard/listings/${data}/edit`);
}

/**
 * Copy one batch of a row's source photos into temporary listing storage.
 * The caller finalizes the returned uploads the same way as a browser upload.
 */
export async function copyImportPhotos(
  runId: string, rowKey: string, offset: number
): Promise<{ error: string } | { uploads: ListingMediaUploadReference[]; next: number | null }> {
  const account = await dealerImportSession();
  if (!account || !uuid.safeParse(runId).success || !Number.isSafeInteger(offset) || offset < 0) {
    return { error: "Import not found." };
  }
  const { data: run } = await readDealerImportRun(account.supabase, account.dealerId, runId);
  const row = run?.rows.find((item) => item.key === rowKey);
  if (!row?.listingId || row.outcome !== "draft") return { error: "Save this vehicle as a draft first." };

  const { data: listing } = await account.supabase.from("listings")
    .select("id, status, images:listing_images(id)")
    .eq("id", row.listingId).eq("seller_id", account.userId).maybeSingle();
  if (!listing || listing.status !== "draft") return { error: "Photos can be added only to your own draft." };
  if (listing.images.length) return { error: "This draft already has photos. Change them in the listing editor." };

  const photos = row.photos.slice(0, MAX_SOURCE_PHOTOS);
  const batch = (await Promise.all(photos.slice(offset, offset + SOURCE_PHOTO_BATCH)
    .map((url) => fetchSourcePhoto(url))))
    .flatMap((photo, index) => photo
      ? [{ ...photo, index: offset + index, hash: createHash("sha256").update(photo.bytes).digest("hex") }] : []);

  // A shared banner or logo would make finalization reject the whole gallery.
  const { data: reused, error } = batch.length ? await account.supabase.from("listing_images")
    .select("image_hash, listings!inner(seller_id)").eq("listings.seller_id", account.userId)
    .neq("listing_id", row.listingId).in("image_hash", batch.map(({ hash }) => hash)) : { data: [], error: null };
  if (error) return { error: "We could not check these photos. Try again." };
  const reusedHashes = new Set((reused ?? []).map((image) => image.image_hash));

  try {
    const uploads = await Promise.all(batch.filter(({ hash }) => !reusedHashes.has(hash)).map((photo) =>
      storeListingMediaUpload(listing.id, {
        clientId: `import-${photo.index}`,
        kind: "image",
        name: `source-photo-${photo.index + 1}.${photo.extension}`,
        size: photo.bytes.length,
        contentType: photo.contentType,
        lastModified: 0,
      }, photo.bytes)));
    const next = offset + SOURCE_PHOTO_BATCH;
    return { uploads, next: next < photos.length ? next : null };
  } catch (cause) {
    console.error("Could not store import photos", cause);
    return { error: "We could not save these photos. Try again." };
  }
}
