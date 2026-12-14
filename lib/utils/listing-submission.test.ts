import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveOwnerListingSubmission,
  getCompletedListingSubmission,
} from "./listing-submission";

test("treats a completed review transition as an idempotent success", () => {
  assert.deepEqual(getCompletedListingSubmission("active"), {
    success: true,
    autoApproved: true,
    alreadySubmitted: true,
  });
  assert.deepEqual(getCompletedListingSubmission("pending"), {
    success: true,
    autoApproved: false,
    alreadySubmitted: true,
  });
  assert.equal(getCompletedListingSubmission("draft"), null);
  assert.equal(getCompletedListingSubmission("rejected"), null);
});

test("finds the matching owner listing within the duplicate price tolerance", () => {
  const match = resolveOwnerListingSubmission(
    [
      { id: "different-price", price: 2_500_000, status: "active" },
      { id: "recoverable-draft", price: 3_000_000, status: "draft" },
    ],
    3_015_000,
    "dealer"
  );

  assert.equal(match.action, "resume");
  assert.deepEqual(match.draft, {
    id: "recoverable-draft",
    price: 3_000_000,
    status: "draft",
  });
});

test("does not match a listing outside the one-percent price tolerance", () => {
  assert.equal(
    resolveOwnerListingSubmission(
      [{ id: "another-listing", price: 3_000_000, status: "active" }],
      3_030_000,
      "dealer"
    ).action,
    "create"
  );
});

test("keeps duplicate protection when both a draft and a live match exist", () => {
  const matches = [
    { id: "recoverable-draft", price: 3_000_000, status: "draft" },
    { id: "live-listing", price: 3_000_000, status: "active" },
  ] as const;
  const decide = (ids?: string[]) =>
    resolveOwnerListingSubmission([...matches], 3_000_000, "dealer", ids);

  assert.deepEqual(decide(), { action: "warn", matches, canConfirm: true });
  assert.equal(decide(["live-listing"]).action, "warn");
  assert.equal(decide(["live-listing", "recoverable-draft"]).action, "create");
});

test("only a dealer confirming the current match can submit a different vehicle", () => {
  const existing = { id: "first", price: 2_150_000, status: "active", trim: "AMG Line" } as const;
  const decide = (dealer: string | null, ids?: string[]) =>
    resolveOwnerListingSubmission([existing], 2_160_000, dealer, ids);

  assert.deepEqual(decide("dealer"), { action: "warn", matches: [existing], canConfirm: true });
  assert.equal(decide("dealer", ["stale"]).action, "warn");
  assert.equal(decide("dealer", ["first"]).action, "create");
  assert.deepEqual(decide(null, ["first"]), { action: "warn", matches: [existing], canConfirm: false });
});

test("a stale confirmation cannot overwrite a remaining draft", () => {
  const draft = { id: "draft", price: 2_150_000, status: "draft" } as const;
  const result = resolveOwnerListingSubmission([draft], draft.price, "dealer", ["first", "draft"]);
  assert.equal(result.action, "warn");
});
