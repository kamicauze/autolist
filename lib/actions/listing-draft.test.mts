import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

type Row = Record<string, unknown>;
let userId = "seller";
let rows: Row[] = [];
const client = {
  auth: { getUser: async () => ({ data: { user: { id: userId } } }) },
  from(table: string) {
    const tests: Array<(row: Row) => boolean> = [];
    let patch: Row | null = null;
    let single = false;
    const run = () => {
      if (table === "dealers") return { data: { id: "dealer" }, error: null };
      if (table !== "listings") return { data: null, error: null };
      const found = rows.filter((row) => tests.every((matches) => matches(row)));
      if (patch) found.forEach((row) => Object.assign(row, JSON.parse(JSON.stringify(patch))));
      return { data: single ? found[0] ?? null : found, error: null };
    };
    const chain = {
      select() { return chain; },
      eq(field: string, value: unknown) { tests.push((row) => row[field] === value); return chain; },
      neq(field: string, value: unknown) { tests.push((row) => row[field] !== value); return chain; },
      update(value: Row) { patch = value; return chain; },
      insert(value: Row) {
        const row = { id: `listing-${rows.length + 1}`, metadata: null, ...value };
        rows.push(row);
        tests.push((candidate) => candidate === row);
        return chain;
      },
      maybeSingle() { single = true; return chain; },
      single() { single = true; return chain; },
      then(resolve: (result: unknown) => unknown) { return Promise.resolve(run()).then(resolve); },
    };
    return chain;
  },
};
const stub = (names: string[]) => ({ namedExports: Object.fromEntries(names.map((name) => [name, () => null])) });
mock.module("@/lib/supabase/server", { namedExports: { createClient: async () => client } });
mock.module("@/lib/supabase/admin", stub(["createAdminClient"]));
mock.module("next/cache", stub(["revalidatePath"]));
mock.module("@/lib/admin/guard", stub(["requireAdminAction"]));
mock.module("@/lib/data/sales-agent-permissions", stub(["getSalesAgentViewerContext"]));
mock.module("@/lib/data/listings", { namedExports: { getActiveSubscriptionPriorityBySellerId: async () => new Map() } });
mock.module("@/lib/server/notifications", stub(["buildListingTitle", "emitNotificationEvent"]));
mock.module("@/lib/server/listing-image-pipeline", stub(["computeListingImageHashes", "renderListingImageVariants", "storeListingImageVariants"]));
mock.module("@/lib/server/listing-media-upload", stub(["createListingMediaUploadTicket", "discardListingImageAssets", "discardListingMediaUploads", "getFinalListingMediaObjectKey", "promoteListingMediaUpload", "readListingMediaUpload"]));
const { completeListingDraft, saveListingDraft, submitListingForReview } = await import("./listings");

const unfinished = {
  make: "", model: "", year: 0, price: 0, currency: "KES" as const, condition: null,
  description: "", features: [], category: "car" as const, phoneNumber: "07",
};
const complete = {
  ...unfinished, make: "Mazda", model: "CX-5", year: 2018, price: 2_000_000, condition: "foreign_used" as const,
  description: "One owner with full service history.", features: ["abs"], phoneNumber: "0712345678",
};

beforeEach(() => { userId = "seller"; rows = []; });

test("saves an unfinished listing as one private draft and updates it on the next save", async () => {
  const first = await saveListingDraft(null, unfinished);
  assert.equal(first.error, undefined);
  assert.deepEqual([rows.length, rows[0].status, rows[0].dealer_id, rows[0].year], [1, "draft", "dealer", 0]);
  assert.equal((rows[0].metadata as Row).category, "car");

  await saveListingDraft(first.id!, { ...unfinished, make: "Mazda", price: 1500 });
  assert.deepEqual([rows.length, rows[0].make, rows[0].price, rows[0].status], [1, "Mazda", 1500, "draft"]);
  // Clearing a value is saved too.
  await saveListingDraft(first.id!, { ...unfinished, make: "Mazda" });
  assert.equal(rows[0].price, 0);
});

test("an unfinished draft cannot be submitted or completed", async () => {
  const { id } = await saveListingDraft(null, { ...unfinished, price: 1500, condition: "new" });
  assert.match(String((await submitListingForReview(id!) as Row).error), /make, model and year/);
  assert.ok((await completeListingDraft(id!, { ...complete, description: "Short" })).error);
  assert.equal(rows[0].status, "draft");
});

test("completing a draft keeps the similar-listing check but ignores the draft itself", async () => {
  const { id } = await saveListingDraft(null, complete);
  assert.equal((await completeListingDraft(id!, complete)).error, undefined);

  rows.push({ ...rows[0], id: "live", status: "active" });
  const warned = await completeListingDraft(id!, complete) as { matches?: Row[]; canConfirm?: boolean };
  assert.deepEqual([warned.matches?.map((match) => match.id), warned.canConfirm], [["live"], true]);
  assert.equal((await completeListingDraft(id!, complete, ["live"])).error, undefined);
});

test("draft saves cannot change a published listing or another seller's draft", async () => {
  const { id } = await saveListingDraft(null, complete);
  rows[0].status = "active";
  assert.match(String((await saveListingDraft(id!, unfinished)).error), /no longer a draft/);
  assert.equal(rows[0].make, "Mazda");
  rows[0].status = "draft";
  userId = "someone-else";
  assert.ok((await saveListingDraft(id!, unfinished)).error);
  assert.equal(rows[0].make, "Mazda");
});
