import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeSiteUrl } from "@/lib/import/website-reader/safe-url";

/**
 * The only website a dealer may import from: the one saved on their
 * dealership (or, failing that, their profile). Null when none is saved
 * or the saved value is not a public web address.
 */
export async function getDealerImportWebsite(supabase: SupabaseClient, userId: string) {
  const [dealerResult, profileResult] = await Promise.all([
    supabase.from("dealers").select("website").eq("profile_id", userId).maybeSingle<{ website: string | null }>(),
    supabase.from("profiles").select("website").eq("id", userId).maybeSingle<{ website: string | null }>(),
  ]);

  const saved = dealerResult.data?.website?.trim() || profileResult.data?.website?.trim() || "";
  return saved ? normalizeSiteUrl(saved) : null;
}
