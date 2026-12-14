import type { SupabaseClient } from "@supabase/supabase-js";
import type { SocialImportProvider } from "@/lib/import/meta-inventory";
import type { ReviewVehicle } from "@/lib/import/inventory-review";

export type DealerImportRun = {
  id: string;
  dealer_id: string;
  initiated_by: string;
  source: "website" | "csv" | SocialImportProvider;
  source_label: string;
  state: "reading" | "ready" | "partial";
  candidates: string[];
  rows: ReviewVehicle[];
  revision: number;
  started_at: string;
  finished_at: string | null;
};

export async function readDealerImportRun(supabase: SupabaseClient, dealerId: string, runId: string) {
  return supabase.from("dealer_import_runs").select("*").eq("dealer_id", dealerId)
    .eq("id", runId).maybeSingle<DealerImportRun>();
}

export async function listDealerImportRuns(supabase: SupabaseClient, dealerId: string) {
  return supabase.from("dealer_import_runs")
    .select("id, source, source_label, state, started_at, finished_at")
    .eq("dealer_id", dealerId).order("started_at", { ascending: false }).limit(15);
}
