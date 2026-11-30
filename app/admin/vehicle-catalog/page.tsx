import { AdminVehicleCatalog } from "@/components/admin/admin-vehicle-catalog";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { requireAdminPage } from "@/lib/admin/guard";
import { getAdminVehicleCatalog } from "@/lib/data/admin-vehicle-catalog";

export default async function AdminVehicleCatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ make?: string | string[]; model?: string | string[] }>;
}) {
  const { supabase } = await requireAdminPage("/admin/vehicle-catalog");
  const { make, model } = await searchParams;
  const catalog = await getAdminVehicleCatalog(supabase, make, model);

  return (
    <div className="space-y-6">
      <AdminPageHeader title="Vehicle Catalog" />
      {catalog ? (
        <AdminVehicleCatalog catalog={catalog} />
      ) : (
        <p role="alert" className="text-sm text-red-700">
          The vehicle catalog could not be loaded. Refresh the page to try again.
        </p>
      )}
    </div>
  );
}
