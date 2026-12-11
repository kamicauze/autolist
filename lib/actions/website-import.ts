"use server";

import { getDashboardAccountContext } from "@/lib/data/dashboard-account";
import { getDealerImportWebsite } from "@/lib/data/dealer-import-website";
import { createPoliteFetcher, discoverCarPages } from "@/lib/import/website-reader/read-site";
import { isPublicWebUrl } from "@/lib/import/website-reader/safe-url";
import { createClient } from "@/lib/supabase/server";

export type FindCarPagesState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "found"; site: string; carPages: number }
  | { status: "none"; site: string };

/**
 * First step of a website import: count the car pages on the website saved
 * on the dealer's own profile. The address is never taken from the request,
 * so a dealer cannot point the reader at someone else's site. Writes nothing.
 */
export async function findDealerCarPages(_previous: FindCarPagesState): Promise<FindCarPagesState> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", message: "Sign in again to import your cars." };

  const account = await getDashboardAccountContext(supabase, user.id);
  if (account.kind !== "dealer") {
    return { status: "error", message: "Website import is available to dealerships." };
  }

  const siteUrl = await getDealerImportWebsite(supabase, user.id);
  if (!siteUrl) {
    return { status: "error", message: "Add your dealership's website to your profile first." };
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
