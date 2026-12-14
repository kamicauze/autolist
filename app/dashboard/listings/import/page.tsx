import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ImportCars } from "@/components/dashboard/listings/import-cars";
import { ImportReview } from "@/components/dashboard/listings/import-review";
import { getDashboardAccountContext } from "@/lib/data/dashboard-account";
import { listDealerImportRuns, readDealerImportRun } from "@/lib/data/dealer-import-runs";
import { getDealerImportWebsite } from "@/lib/data/dealer-import-website";
import { getMetaImportConfig } from "@/lib/import/meta-import-session";
import { socialImportProviders } from "@/lib/import/meta-inventory";
import { createClient } from "@/lib/supabase/server";
import { GLOBAL_CAR_FEATURE_MASTER } from "@/lib/constants/marketplace";

export const metadata = { title: "Import your cars" };
export const maxDuration = 60;

export default async function ImportCarsPage({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/dashboard/listings/import");

  const account = await getDashboardAccountContext(supabase, user.id);
  if (account.kind !== "dealer" || !account.dealerId) redirect("/dashboard/listings");

  const { run } = await searchParams;
  if (run) {
    if (!z.uuid().safeParse(run).success) notFound();
    const result = await readDealerImportRun(supabase, account.dealerId, run);
    if (result.error) throw new Error("Could not read the saved import.");
    if (!result.data) notFound();
    const { rows, source, source_label, state, candidates } = result.data;
    const inventory = state === "reading" ? [] : (await supabase.from("listings")
      .select("id, make, model, year, price, status").eq("dealer_id", account.dealerId)
      .eq("seller_id", user.id).not("status", "in", "(sold,removed)").limit(500)).data ?? [];

    return (
      <ImportReview
        runId={run}
        source={source}
        sourceLabel={source_label}
        state={state}
        rows={state === "reading" ? [] : rows}
        processed={rows.length}
        total={candidates.length}
        inventory={inventory}
        featureOptions={state === "reading" ? [] : GLOBAL_CAR_FEATURE_MASTER.map(({ id, label }) => ({ id, label }))}
      />
    );
  }

  const [website, history] = await Promise.all([
    getDealerImportWebsite(supabase, user.id),
    listDealerImportRuns(supabase, account.dealerId),
  ]);
  return <ImportCars website={website ? new URL(website).hostname : null} history={history.data ?? []}
    socialSources={socialImportProviders.filter((provider) => getMetaImportConfig(provider))} />;
}
