import { redirect } from "next/navigation";
import { ImportCars } from "@/components/dashboard/listings/import-cars";
import { getDashboardAccountContext } from "@/lib/data/dashboard-account";
import { getDealerImportWebsite } from "@/lib/data/dealer-import-website";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Import your cars" };

export default async function ImportCarsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=/dashboard/listings/import");
  }

  const accountContext = await getDashboardAccountContext(supabase, user.id);
  if (accountContext.kind !== "dealer") {
    redirect("/dashboard/listings");
  }

  const website = await getDealerImportWebsite(supabase, user.id);

  return <ImportCars website={website ? new URL(website).hostname : null} />;
}
