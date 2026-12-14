import { createHmac } from "node:crypto";
import { z } from "zod";
import { mapReviewFeatures, type ReviewVehicle } from "./inventory-review";
import { normalizeField, parseNumber } from "./website-reader/extract";

export const socialImportProviders = ["facebook", "instagram"] as const;
export const socialImportProvider = z.enum(socialImportProviders);
export type SocialImportProvider = z.infer<typeof socialImportProvider>;
export const socialImportNames = { facebook: "Facebook", instagram: "Instagram" };
export const metaId = z.string().regex(/^\d+(?:_\d+)?$/).max(100);
const graphVersion = "v27.0";
const facebookReadScopes = ["pages_show_list", "pages_read_engagement"];
const instagramReadScope = "instagram_basic";

export type MetaImportConfig = {
  provider: SocialImportProvider;
  origin: string;
  appId: string;
  secret: string;
  configId: string;
};

export class MetaImportPermissionError extends Error {
  constructor() {
    super("Meta did not grant the expected read-only import permissions.");
    this.name = "MetaImportPermissionError";
  }
}

export type SocialPost = {
  id: string;
  text: string;
  permalink?: string;
  photos: string[];
};

const token = z.object({ access_token: z.string().min(1), expires_in: z.number().positive().optional() });
const tokenPermissions = z.object({
  data: z.object({ is_valid: z.literal(true), app_id: z.string(), type: z.literal("USER"), scopes: z.array(z.string()) }),
});
const metaError = z.object({ error: z.object({ code: z.number().int(), error_subcode: z.number().int().optional() }) });
const facebookPages = z.object({
  data: z.array(z.object({
    id: metaId, name: z.string(), access_token: z.string(),
    instagram_business_account: z.object({ id: metaId, username: z.string() }).nullish(),
  })),
});

const facebookImage = z.object({ media: z.object({ image: z.object({ src: z.string() }).optional() }).optional() });
const facebookPosts = z.object({
  data: z.array(z.object({
    id: metaId, message: z.string().optional(), permalink_url: z.string().optional(), full_picture: z.string().optional(),
    attachments: z.object({
      data: z.array(facebookImage.extend({ subattachments: z.object({ data: z.array(facebookImage) }).optional() })),
    }).optional(),
  })),
});
const instagramImage = z.object({ media_type: z.string(), media_url: z.string().optional() });
const instagramPosts = z.object({
  data: z.array(instagramImage.extend({
    id: metaId, caption: z.string().optional(), permalink: z.string().optional(),
    children: z.object({ data: z.array(instagramImage) }).optional(),
  })),
});

function validMetaUrl(value: string | undefined, hosts: string[]) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password && !url.port &&
      hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) return url.href;
  } catch {
    return undefined;
  }
}

function photos(urls: (string | undefined)[]) {
  return [...new Set(urls.map((url) => validMetaUrl(url, ["fbcdn.net", "cdninstagram.com"]))
    .filter((url): url is string => Boolean(url)))].slice(0, 20);
}

export function metaCallbackUrl(config: MetaImportConfig) {
  return `${config.origin}/auth/dealer-import/${config.provider}/callback`;
}

export function metaAuthorizationUrl(config: MetaImportConfig, state: string) {
  const url = new URL(`https://www.facebook.com/${graphVersion}/dialog/oauth`);
  url.search = new URLSearchParams({
    client_id: config.appId,
    redirect_uri: metaCallbackUrl(config),
    response_type: "code",
    state,
    config_id: config.configId,
  }).toString();
  return url;
}

async function metaResponse(url: URL, request: RequestInit, fetcher: typeof fetch, step?: "token exchange" | "token inspection") {
  const response = await fetcher(url, { ...request, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!response.ok) {
    if (step) {
      const details = metaError.safeParse(await response.json().catch(() => null));
      console.warn("Meta import request failed", {
        step, status: response.status, code: details.data?.error.code, subcode: details.data?.error.error_subcode,
      });
    }
    throw new Error("Meta could not complete the request.");
  }
  return response.json() as Promise<unknown>;
}

export async function exchangeMetaCode(config: MetaImportConfig, code: string, fetcher = fetch) {
  const url = new URL(`https://graph.facebook.com/${graphVersion}/oauth/access_token`);
  url.search = new URLSearchParams({
    client_id: config.appId, client_secret: config.secret, redirect_uri: metaCallbackUrl(config), code,
  }).toString();
  const access = token.parse(await metaResponse(url, {}, fetcher, "token exchange"));

  const inspection = new URL(`https://graph.facebook.com/${graphVersion}/debug_token`);
  inspection.searchParams.set("input_token", access.access_token);
  const inspected = tokenPermissions.safeParse(await metaResponse(inspection, {
    method: "GET", headers: { Authorization: `Bearer ${config.appId}|${config.secret}` },
  }, fetcher, "token inspection"));
  if (!inspected.success) {
    console.warn("Meta import token metadata rejected", {
      provider: config.provider, fields: inspected.error.issues.map(({ path }) => path.join(".")),
    });
    throw new Error("Meta could not verify the import connection.");
  }
  const { data } = inspected.data;
  const required = config.provider === "facebook" ? facebookReadScopes : [...facebookReadScopes, instagramReadScope];
  const allowed = new Set([...required, "public_profile"]);
  const missing = required.filter((scope) => !data.scopes.includes(scope));
  const extra = data.scopes.filter((scope) => !allowed.has(scope));
  if (data.app_id !== config.appId || missing.length || extra.length) {
    console.warn("Meta import scopes rejected", {
      provider: config.provider, appMatches: data.app_id === config.appId,
      missing, extra: extra.map((scope) => /^[a-z_]{1,60}$/.test(scope) ? scope : "unknown"),
    });
    throw new MetaImportPermissionError();
  }
  return access;
}

async function readGraph(config: MetaImportConfig, path: string, accessToken: string, query: Record<string, string>, fetcher: typeof fetch) {
  const url = new URL(`https://graph.facebook.com/${graphVersion}/${path}`);
  url.search = new URLSearchParams(query).toString();
  url.searchParams.set("appsecret_proof", createHmac("sha256", config.secret).update(accessToken).digest("hex"));
  return metaResponse(url, { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } }, fetcher);
}

async function getFacebookPages(config: MetaImportConfig, accessToken: string, fetcher: typeof fetch) {
  return facebookPages.parse(await readGraph(config, "me/accounts", accessToken, {
    fields: config.provider === "instagram" ? "id,name,access_token,instagram_business_account{id,username}" : "id,name,access_token",
    limit: "100",
  }, fetcher)).data;
}

export async function listSocialImportAccounts(config: MetaImportConfig, accessToken: string, fetcher = fetch) {
  const pages = await getFacebookPages(config, accessToken, fetcher);
  return pages.flatMap(({ id, name, instagram_business_account: instagram }) => {
    if (config.provider === "facebook") return [{ id, name }];
    return instagram ? [{ id, name: `@${instagram.username}` }] : [];
  });
}

export async function listSocialImportPosts(config: MetaImportConfig, accessToken: string, pageId?: string, fetcher = fetch) {
  const page = (await getFacebookPages(config, accessToken, fetcher)).find(({ id }) => id === pageId);
  if (!page) throw new Error("Select one of your connected Facebook Pages.");
  if (config.provider === "instagram") {
    const account = page.instagram_business_account;
    if (!account) throw new Error("Select a Page linked to your Instagram professional account.");
    const result = instagramPosts.parse(await readGraph(config, `${account.id}/media`, accessToken, {
      fields: "id,caption,permalink,media_type,media_url,children{media_type,media_url}", limit: "25",
    }, fetcher));
    return result.data.map((item): SocialPost => ({
      id: item.id, text: item.caption ?? "", permalink: validMetaUrl(item.permalink, ["instagram.com"]),
      photos: photos((item.children?.data ?? [item]).filter((image) => image.media_type === "IMAGE").map((image) => image.media_url)),
    }));
  }

  const result = facebookPosts.parse(await readGraph(config, `${page.id}/posts`, page.access_token, {
    fields: "id,message,permalink_url,full_picture,attachments{media,subattachments{media}}", limit: "25",
  }, fetcher));
  return result.data.map((item): SocialPost => ({
    id: item.id, text: item.message ?? "", permalink: validMetaUrl(item.permalink_url, ["facebook.com"]),
    photos: photos([...(item.attachments?.data ?? []).flatMap((attachment) =>
      (attachment.subattachments?.data ?? [attachment]).map((photo) => photo.media?.image?.src)), item.full_picture]),
  }));
}

export function socialPostToReview(post: SocialPost): ReviewVehicle {
  const labels = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const line of post.text.split(/\r?\n/)) {
    const match = /^\s*([a-z ]+?)\s*:\s*(.+)$/i.exec(line);
    if (!match) continue;
    const label = match[1].trim().toLowerCase();
    const value = match[2].trim();
    if (labels.has(label) && labels.get(label) !== value) ambiguous.add(label);
    labels.set(label, value);
  }
  const field = (name: string) => ambiguous.has(name) ? "" : labels.get(name) ?? "";
  const make = field("make").slice(0, 100);
  const model = field("model").slice(0, 100);
  const year = /^\d{4}$/.test(field("year")) ? parseNumber("year", field("year")) : null;
  const priceLine = field("price");
  const priceMatch = /^(?:ksh\.?|kes)\s*([\d,]+)$|^([\d,]+)\s*(?:ksh\.?|kes)$/i.exec(priceLine);
  const price = priceMatch ? parseNumber("price", priceMatch[1] ?? priceMatch[2]) : null;
  const mileageText = field("mileage");
  const mileage = /^[\d,]+\s*km$/i.test(mileageText) ? parseNumber("mileage", mileageText) : null;
  const notes: string[] = [];
  if (make.length < 2 || !model) notes.push("Confirm the make and model from the original post.");
  if (!year || !price) notes.push("Enter a valid year and asking price in KSh.");
  if (!post.photos.length) notes.push("This post did not provide any source photos.");
  return {
    key: post.id, stockId: post.id, url: post.permalink,
    title: [year, make, model].filter(Boolean).join(" ") || post.text.trim().split("\n")[0].slice(0, 100) || "Social post",
    make, model, year: year?.toString() ?? "", price: price?.toString() ?? "", mileage: mileage?.toString() ?? "",
    condition: String(normalizeField("condition", field("condition")) ?? ""),
    fuel: field("fuel").slice(0, 80),
    transmission: field("transmission").slice(0, 80),
    description: post.text.trim().slice(0, 800),
    photos: post.photos,
    ...mapReviewFeatures(field("features").split(/[,;]/).map((feature) => feature.trim())),
    notes,
    outcome: notes.length ? "needs_details" : "ready",
  };
}
