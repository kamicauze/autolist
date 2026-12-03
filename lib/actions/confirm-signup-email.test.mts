import assert from "node:assert/strict";
import { mock, test } from "node:test";

const verifiedUser = { id: "verified-dealer" };
type VerificationResult = {
  data: { user: typeof verifiedUser | null; session: object | null };
  error: Error | null;
};
const verifyOtp = mock.fn<(params: { token_hash: string; type: string }) => Promise<VerificationResult>>(async () => ({
  data: { user: verifiedUser, session: {} },
  error: null,
}));
const from = mock.fn((table: string) => ({
  select: () => ({
    eq: () => ({
      maybeSingle: async () => ({ data: table === "profiles" ? { role: "dealer", deactivated_at: null } : null }),
    }),
  }),
}));
const client = { auth: { verifyOtp }, from };

mock.module("next/navigation", { namedExports: { redirect: (path: string) => { throw new Error(path); } } });
mock.module("@/lib/supabase/server", { namedExports: { createClient: async () => client } });

const { confirmSignupEmail } = await import("./auth-verification");

test("confirms the signup token and routes the verified dealer to setup", async () => {
  const form = new FormData();
  form.set("token_hash", "signup-token-hash");
  form.set("next", "/register/dealer");

  await assert.rejects(confirmSignupEmail(form), { message: "/register/dealer" });
  assert.deepEqual(verifyOtp.mock.calls[0].arguments, [{ type: "signup", token_hash: "signup-token-hash" }]);
  assert.deepEqual(from.mock.calls.map(({ arguments: args }) => args[0]), ["profiles"]);
});

test("drops external destinations and rejects a missing token before reaching Auth", async () => {
  verifyOtp.mock.resetCalls();
  const form = new FormData();
  form.set("next", "//other.example");

  await assert.rejects(confirmSignupEmail(form), { message: "/login?verification=failed" });
  assert.equal(verifyOtp.mock.callCount(), 0);

  form.set("token_hash", "signup-token-hash");
  await assert.rejects(confirmSignupEmail(form), { message: "/register/dealer" });
  assert.deepEqual(from.mock.calls.at(-1)?.arguments, ["dealers"]);
});

test("returns expired or used links to sign-in and preserves onboarding for resend", async () => {
  verifyOtp.mock.mockImplementationOnce(async () => ({
    data: { user: null, session: null },
    error: new Error("Email link is invalid or has expired"),
  }));
  const form = new FormData();
  form.set("token_hash", "used-token-hash");
  form.set("next", "/register/dealer");

  await assert.rejects(confirmSignupEmail(form), { message: "/login?verification=failed&next=%2Fregister%2Fdealer" });
});
