import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Turn what a dealer typed ("urbandrive.co.ke", "https://www.site.com/cars")
 * into a site address we are willing to read, or null.
 */
export function normalizeSiteUrl(input: string) {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed || /\s/.test(trimmed)) return null;

  let url: URL;
  try {
    url = new URL(/^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = url.hostname;
  const isDomain = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(host);
  if (!isDomain || url.username || url.password || url.port) return null;
  if (/\.(local|localhost|internal|lan|home|test|invalid|example)$/.test(host)) return null;

  return `https://${host}`;
}

/** Loopback, private-network, link-local and other addresses that are never a dealer's public site. */
export function isPrivateAddress(address: string) {
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (version === 6) {
    const lower = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPrivateAddress(mapped[1]);
    return lower === "::" || lower === "::1" || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
  }
  return true;
}

/** True when the URL is plain http(s) on a hostname that resolves only to public addresses. */
export async function isPublicWebUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    if (url.port || isIP(url.hostname.replace(/^\[|\]$/g, ""))) return false;
    const addresses = await lookup(url.hostname, { all: true });
    return addresses.length > 0 && addresses.every((entry) => !isPrivateAddress(entry.address));
  } catch {
    return false;
  }
}
