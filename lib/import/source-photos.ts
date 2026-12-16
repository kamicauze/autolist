import sharp from "sharp";
import { LISTING_IMAGE_MAX_BYTES } from "@/lib/listing-media-upload";
import { isPublicWebUrl } from "./website-reader/safe-url";

const PHOTO_TYPES: Record<string, { contentType: string; extension: string }> = {
  jpeg: { contentType: "image/jpeg", extension: "jpg" },
  png: { contentType: "image/png", extension: "png" },
  webp: { contentType: "image/webp", extension: "webp" },
};

async function readLimited(response: Response, maxBytes: number) {
  if (!response.body || Number(response.headers.get("content-length") ?? 0) > maxBytes) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return size ? Buffer.concat(chunks) : null;
}

/** Download one photo from a public address. Returns null when it cannot be used. */
export async function fetchSourcePhoto(
  url: string,
  { isAllowedUrl = isPublicWebUrl, fetcher = fetch, timeoutMs = 8000 }: {
    /** Checked for the first URL and every redirect hop. */
    isAllowedUrl?: (url: string) => Promise<boolean>;
    fetcher?: typeof fetch;
    timeoutMs?: number;
  } = {},
) {
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    let current = url;
    for (let hop = 0; hop < 4; hop += 1) {
      if (new URL(current).protocol !== "https:" || !(await isAllowedUrl(current))) return null;
      const response = await fetcher(current, {
        headers: { accept: "image/jpeg,image/png,image/webp" },
        redirect: "manual",
        signal,
      });
      const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
      if (location) {
        await response.body?.cancel();
        current = new URL(location, current).toString();
        continue;
      }
      if (!response.ok) return null;
      const bytes = await readLimited(response, LISTING_IMAGE_MAX_BYTES);
      // Trust the file itself, not the header the other site sent.
      const type = bytes ? PHOTO_TYPES[(await sharp(bytes).metadata()).format ?? ""] : undefined;
      return bytes && type ? { bytes, ...type } : null;
    }
    return null;
  } catch {
    return null;
  }
}
