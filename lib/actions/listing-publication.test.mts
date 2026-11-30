import assert from "node:assert/strict";
import { mock, test } from "node:test";

let userId = "listing-owner";
let listing = { id: "listing-sample", seller_id: "listing-owner", dealer_id: null as string | null, assigned_agent_id: null, status: "draft", make: "Toyota", model: "Corolla", year: 2020, price: 0, condition: null as string | null, metadata: {} as Record<string, unknown> };
const updates: Array<Record<string, unknown>> = [];
let imageReads = 0;
let imageCount = 3;
let dealerError: { message: string } | null = null;
let dealer: { id: string; profile_id: string; status: string } | null = null;
const client = {
  auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
  from(table: string) {
    let update: Record<string, unknown> | null = null;
    const filters: Record<string, unknown> = {};
    if (table === "listing_images") imageReads++;
    const chain = {
      select() { return chain; }, eq(field: string, value: unknown) { filters[field] = value; return chain; },
      update(value: Record<string, unknown>) { update = value; updates.push(value); return chain; },
      maybeSingle: async () => ({ data: table === "profiles" ? { role: "buyer" } : table === "dealers" ? (dealer && Object.entries(filters).every(([field, value]) => dealer?.[field as keyof typeof dealer] === value) ? dealer : null) : update ? { status: update.status } : listing, error: table === "dealers" ? dealerError : null }),
      then(resolve: (result: unknown) => unknown) { return Promise.resolve({ data: null, count: imageCount, error: null }).then(resolve); },
    };
    return chain;
  },
};
mock.module("@/lib/supabase/server", { namedExports: { createClient: async () => client } });
mock.module("@/lib/supabase/admin", { namedExports: { createAdminClient: () => { throw Error("Privileged client unexpected"); } } });
mock.module("next/cache", { namedExports: { revalidatePath() {} } });
mock.module("@/lib/admin/guard", { namedExports: { requireAdminAction: async () => ({ error: "Unauthorized" }) } });
mock.module("@/lib/data/sales-agent-permissions", { namedExports: { getSalesAgentViewerContext: async () => null } });
mock.module("@/lib/data/listings", { namedExports: { getActiveSubscriptionPriorityBySellerId: async () => new Map() } });
mock.module("@/lib/server/notifications", { namedExports: { buildListingTitle: () => "Listing sample", emitNotificationEvent: async () => null } });
mock.module("@/lib/server/listing-image-pipeline", { namedExports: { computeListingImageHashes() {}, renderListingImageVariants() {}, storeListingImageVariants() {} } });
mock.module("@/lib/server/listing-media-upload", { namedExports: Object.fromEntries(["createListingMediaUploadTicket", "discardListingImageAssets", "discardListingMediaUploads", "getFinalListingMediaObjectKey", "promoteListingMediaUpload", "readListingMediaUpload"].map((name) => [name, () => null])) });
const { updateListing, submitListingForReview } = await import("./listings");
const failure = (result: object) => "error" in result ? String(result.error) : "";

test("final submission rejects incomplete persisted commercial fields before media/status writes", async () => {
  assert.match(failure(await submitListingForReview(listing.id)), /condition.*positive price/);
  assert.equal(imageReads, 0);
  listing = { ...listing, price: 1000000 };
  assert.ok(failure(await submitListingForReview(listing.id)));
  listing = { ...listing, condition: "locally_used", price: 0 };
  assert.ok(failure(await submitListingForReview(listing.id)));
  assert.equal(updates.length, 0);
  listing = { ...listing, price: 1000000 };
  assert.equal((await submitListingForReview(listing.id)).success, true);
  assert.equal(updates.at(-1)?.status, "pending");
});

test("partial edits retain their contract while supplied condition/price are validated", async () => {
  const before = updates.length;
  assert.equal((await updateListing(listing.id, { price: 0 })).error, "Price must be positive.");
  assert.equal((await updateListing(listing.id, { condition: "" as never })).error, "Select a valid condition.");
  assert.equal(updates.length, before);
  assert.equal((await updateListing(listing.id, { description: "Partial draft edit remains supported" })).success, true);
  assert.equal((await updateListing(listing.id, { condition: "used" as never, price: 900000 })).success, true);
  assert.equal(updates.at(-1)?.condition, "locally_used");
  assert.equal(updates.at(-1)?.price, 900000);
});

test("location edits preserve county and normalize supplied town/area without rewriting omitted metadata", async () => {
  listing = { ...listing, metadata: { county: "Nakuru", cityTown: "Legacy TOWN", locationArea: "Existing Area" } };
  assert.equal((await updateListing(listing.id, { description: "Keep existing location" })).success, true);
  assert.equal((updates.at(-1)?.metadata as Record<string, unknown>).cityTown, "Legacy TOWN");
  assert.equal((await updateListing(listing.id, { county: "Kiambu", cityTown: "  custom   town ", locationArea: "  plot 12B  ABC HQ ", country: "Kenya" })).success, true);
  const metadata = updates.at(-1)?.metadata as Record<string, unknown>;
  assert.equal(metadata.county, "Kiambu");
  assert.equal(metadata.cityTown, "Custom Town");
  assert.equal(metadata.locationArea, "Plot 12B ABC HQ");
});

test("ownership access checks remain ahead of editing and publication validation", async () => {
  userId = "unrelated-buyer";
  const before = updates.length;
  assert.match(String((await updateListing(listing.id, { price: 0 })).error), /not editable/);
  assert.match(failure(await submitListingForReview(listing.id)), /not editable/);
  assert.equal(updates.length, before);
});


test("registered dealers publish before approval without changing verification status", async () => {
  userId = "listing-owner";
  listing = { ...listing, status: "draft", price: 1000000, condition: "locally_used", dealer_id: "sample-dealer" };
  for (const status of ["PENDING", "APPROVED", "REJECTED"]) {
    dealer = { id: "sample-dealer", profile_id: listing.seller_id, status };
    const result = await submitListingForReview(listing.id);
    assert.equal(result.success, true);
    assert.equal(result.autoApproved, true);
    assert.equal(updates.at(-1)?.status, "active");
    assert.equal(dealer.status, status);
  }
  imageCount = 2;
  const before = updates.length;
  assert.match(failure(await submitListingForReview(listing.id)), /Minimum 3/);
  assert.equal(updates.length, before);
  imageCount = 3;
});

test("missing or unrelated dealership records cannot auto-publish a listing", async () => {
  userId = "listing-owner";
  for (const candidate of [null, { id: "sample-dealer", profile_id: "another-owner", status: "APPROVED" }]) {
    dealer = candidate;
    assert.equal((await submitListingForReview(listing.id)).autoApproved, false);
    assert.equal(updates.at(-1)?.status, "pending");
  }
});


test("a dealership lookup failure preserves the draft for retry", async () => {
  dealerError = { message: "Dealership lookup unavailable" };
  const before = updates.length;
  assert.equal(failure(await submitListingForReview(listing.id)), dealerError.message);
  assert.equal(updates.length, before);
  dealerError = null;
});

test("import details require a dealer and an eligible condition, and clear when the vehicle becomes local", async () => {
  const importDetails = { country: " Japan ", priceIncludesTax: false };
  listing = { ...listing, dealer_id: null, condition: "foreign_used", metadata: { cityTown: "Nairobi" } };
  assert.match(failure(await updateListing(listing.id, { importDetails })), /registered dealers/);

  listing = { ...listing, dealer_id: "sample-dealer", condition: "locally_used" };
  assert.match(failure(await updateListing(listing.id, { importDetails })), /brand-new or foreign-used/);
  assert.match(failure(await updateListing(listing.id, {
    condition: "new", importDetails: { ...importDetails, country: "Kenya" },
  })), /outside Kenya/);

  assert.equal((await updateListing(listing.id, { condition: "foreign_used", importDetails })).success, true);
  const persisted = { cityTown: "Nairobi", importDetails: { country: "Japan", priceIncludesTax: false } };
  assert.deepEqual(updates.at(-1)?.metadata, persisted);
  assert.equal(updates.at(-1)?.status, undefined);

  listing = { ...listing, condition: "foreign_used", metadata: persisted };
  await updateListing(listing.id, { price: 1_200_000 });
  assert.deepEqual(updates.at(-1)?.metadata, persisted);
  await updateListing(listing.id, { importDetails: null });
  assert.deepEqual(updates.at(-1)?.metadata, { cityTown: "Nairobi" });
  await updateListing(listing.id, { condition: "locally_used" });
  assert.deepEqual(updates.at(-1)?.metadata, { cityTown: "Nairobi" });
});
