"use server";

import { getDashboardAccountContext } from "@/lib/data/dashboard-account";
import { createPoliteFetcher, discoverCarPages } from "@/lib/import/website-reader/read-site";
import { isPublicWebUrl, normalizeSiteUrl } from "@/lib/import/website-reader/safe-url";
import { createClient } from "@/lib/supabase/server";

export type FindCarPagesState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "found"; site: string; carPages: number }
  | { status: "none"; site: string };

/**
 * First step of a website import: check the address and count the car pages
 * on it. Reads the dealer's public site only and writes nothing.
 */
export async function findDealerCarPages(
  _previous: FindCarPagesState,
  formData: FormData
): Promise<FindCarPagesState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", message: "Sign in again to import your cars." };

  const account = await getDashboardAccountContext(supabase, user.id);
  if (account.kind !== "dealer") {
    return { status: "error", message: "Website import is available to dealerships." };
  }

  const siteUrl = normalizeSiteUrl(String(formData.get("website") ?? ""));
  if (!siteUrl) {
    return { status: "error", message: "Enter your website address, for example yourdealership.co.ke." };
  }
  const site = new URL(siteUrl).hostname;
  if (!(await isPublicWebUrl(siteUrl))) {
    return { status: "error", message: `We could not reach ${site}. Check the address and try again.` };
  }

  const fetcher = createPoliteFetcher({ timeoutMs: 15000, isAllowedUrl: isPublicWebUrl });
  const home = await fetcher(siteUrl);
  if (home.status !== 200) {
    return { status: "error", message: `We could not open ${site}. Check the address and try again.` };
  }

  const discovery = await discoverCarPages({ siteUrl, fetcher });
  return discovery.candidates.length
    ? { status: "found", site, carPages: discovery.candidates.length }
    : { status: "none", site };
}
