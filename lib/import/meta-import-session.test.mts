import assert from "node:assert/strict";
import { mock, test } from "node:test";

const jar = new Map<string, { value: string; options: { secure: boolean; httpOnly: boolean; sameSite: string; maxAge: number } }>();
mock.module("server-only", { namedExports: {} });
mock.module("next/headers", { namedExports: {
  cookies: async () => ({
    get: (name: string) => jar.get(name),
    set: (name: string, value: string, options: NonNullable<ReturnType<typeof jar.get>>["options"]) => jar.set(name, { value, options }),
  }),
} });

const { clearMetaImportCookie, readMetaImportCookie, writeMetaImportCookie } = await import("./meta-import-session");
const config = {
  provider: "instagram" as const, appId: "123", configId: "789", origin: "https://staging.example.test",
  secret: "sample-app-secret", sessionKey: Buffer.alloc(32, 1),
};

test("the short-lived Meta cookie is encrypted and bound to the actor, dealership, and purpose", async () => {
  const scope = { purpose: "token" as const, userId: "sample-actor", dealerId: "sample-dealer", provider: config.provider };
  const cookieName = "__Host-dealer-import-instagram-token";
  await writeMetaImportCookie(config, scope, "sample-access-token", 300);
  const cookie = jar.get(cookieName);
  assert.ok(cookie);
  assert.deepEqual({ ...cookie.options }, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 300 });
  assert.equal(cookie.value.includes("sample-access-token"), false);
  assert.equal(await readMetaImportCookie(config, scope), "sample-access-token");
  assert.equal(await readMetaImportCookie(config, { ...scope, userId: "another-actor" }), null);
  assert.equal(await readMetaImportCookie(config, { ...scope, dealerId: "another-dealer" }), null);
  jar.set("__Host-dealer-import-instagram-state", cookie);
  assert.equal(await readMetaImportCookie(config, { ...scope, purpose: "state" }), null);
  jar.set(cookieName, { ...cookie, value: (cookie.value[0] === "A" ? "B" : "A") + cookie.value.slice(1) });
  assert.equal(await readMetaImportCookie(config, scope), null);

  await clearMetaImportCookie(scope);
  assert.equal(jar.get(cookieName)?.options.maxAge, 0);
  assert.equal(await readMetaImportCookie(config, scope), null);
});
