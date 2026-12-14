import "server-only";

import { getDashboardAccountContext } from "@/lib/data/dashboard-account";
import { createClient } from "@/lib/supabase/server";

export async function dealerImportSession() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const [account, profile] = await Promise.all([
    getDashboardAccountContext(supabase, user.id),
    supabase.from("profiles").select("deactivated_at").eq("id", user.id).maybeSingle(),
  ]);
  if (!profile.data || profile.data.deactivated_at || account.kind !== "dealer" || !account.dealerId) return null;
  return { supabase, dealerId: account.dealerId, userId: user.id };
}
