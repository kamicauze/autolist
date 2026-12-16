import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";

const { LISTING_IMAGE_MAX_BYTES } = await import("@/lib/listing-media-upload");
const { fetchSourcePhoto } = await import("./source-photos");

const isAllowedUrl = async (url: string) => !url.includes("private");
const photo = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } }).webp().toBuffer();
const respond = (routes: Record<string, () => Response>) => {
  const requested: string[] = [];
  const fetcher = (async (url: string) => { requested.push(url); return routes[url](); }) as unknown as typeof fetch;
  return { requested, options: { isAllowedUrl, fetcher } };
};

test("keeps the original bytes and reads the type from the file, not the header", async () => {
  const { options } = respond({
    "https://dealer.example/a": () => new Response(null, { status: 302, headers: { location: "/b" } }),
    "https://dealer.example/b": () => new Response(new Uint8Array(photo), { headers: { "content-type": "image/jpeg" } }),
  });
  const result = await fetchSourcePhoto("https://dealer.example/a", options);
  assert.equal(result?.contentType, "image/webp");
  assert.deepEqual(result?.bytes, photo);
});

test("never requests a blocked address, including after a redirect", async () => {
  const { requested, options } = respond({
    "https://dealer.example/a": () => new Response(null, { status: 302, headers: { location: "https://private.example/x" } }),
  });
  assert.equal(await fetchSourcePhoto("https://dealer.example/a", options), null);
  assert.equal(await fetchSourcePhoto("http://dealer.example/a", options), null);
  assert.deepEqual(requested, ["https://dealer.example/a"]);
});

test("rejects missing, oversized and non-photo responses", async () => {
  const { options } = respond({
    "https://dealer.example/gone": () => new Response("", { status: 404 }),
    "https://dealer.example/large": () => new Response(new Uint8Array(LISTING_IMAGE_MAX_BYTES + 1)),
    "https://dealer.example/page": () => new Response("<html></html>", { headers: { "content-type": "image/png" } }),
    "https://dealer.example/svg": () => new Response('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'),
  });
  for (const path of ["gone", "large", "page", "svg"]) {
    assert.equal(await fetchSourcePhoto(`https://dealer.example/${path}`, options), null, path);
  }
});
