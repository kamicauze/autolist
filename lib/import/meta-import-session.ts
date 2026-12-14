import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { socialImportProvider, type MetaImportConfig, type SocialImportProvider } from "./meta-inventory";

const sessionMinutes = 15;
const cookieContent = z.object({
  purpose: z.enum(["state", "token"]),
  provider: socialImportProvider,
  dealerId: z.string(),
  userId: z.string(),
  value: z.string().min(1),
  expiresAt: z.number(),
});

type Scope = Pick<z.infer<typeof cookieContent>, "purpose" | "provider" | "dealerId" | "userId">;
type Config = MetaImportConfig & { sessionKey: Buffer };

export function getMetaImportConfig(provider: SocialImportProvider): Config | null {
  if (process.env.DEALER_SOCIAL_IMPORT_ENABLED !== "true") return null;
  const appId = process.env.DEALER_IMPORT_FACEBOOK_APP_ID;
  const secret = process.env.DEALER_IMPORT_FACEBOOK_APP_SECRET;
  const configId = provider === "facebook" ? process.env.DEALER_IMPORT_FACEBOOK_CONFIG_ID : process.env.DEALER_IMPORT_INSTAGRAM_CONFIG_ID;
  const sessionKey = Buffer.from(process.env.DEALER_IMPORT_SOCIAL_SESSION_KEY ?? "", "base64url");
  if (!appId || !secret || !configId || sessionKey.length !== 32) return null;
  try {
    const origin = new URL(process.env.DEALER_IMPORT_META_ORIGIN ?? "");
    if (origin.protocol !== "https:" || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== "/") return null;
    return { provider, appId, secret, configId, sessionKey, origin: origin.origin };
  } catch {
    return null;
  }
}

function cookieName({ purpose, provider }: Scope) {
  return `__Host-dealer-import-${provider}-${purpose}`;
}

export async function writeMetaImportCookie(config: Config, scope: Scope, value: string, providerLifetime?: number) {
  const maxAge = Math.min(sessionMinutes * 60, providerLifetime ?? sessionMinutes * 60);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", config.sessionKey, iv);
  const content = JSON.stringify({ ...scope, value, expiresAt: Date.now() + maxAge * 1_000 });
  const encrypted = Buffer.concat([cipher.update(content, "utf8"), cipher.final()]);
  const cookie = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
  if (cookie.length > 3800) throw new Error("The Meta sign-in could not be stored.");
  (await cookies()).set(cookieName(scope), cookie, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge });
}

export async function readMetaImportCookie(config: Config, scope: Scope) {
  const value = (await cookies()).get(cookieName(scope))?.value;
  if (!value || value.length > 3800) return null;
  try {
    const bytes = Buffer.from(value, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", config.sessionKey, bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(12, 28));
    const raw = Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8");
    const content = cookieContent.parse(JSON.parse(raw));
    if (content.expiresAt <= Date.now() || content.purpose !== scope.purpose || content.provider !== scope.provider ||
        content.dealerId !== scope.dealerId || content.userId !== scope.userId) return null;
    return content.value;
  } catch {
    return null;
  }
}

export async function clearMetaImportCookie(scope: Scope) {
  (await cookies()).set(cookieName(scope), "", { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0 });
}
