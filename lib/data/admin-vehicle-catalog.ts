import type { createClient } from "@/lib/supabase/server";

type CatalogOption = { id: number; name: string };
type CatalogData = {
  makes: CatalogOption[];
  models: CatalogOption[];
  trims: CatalogOption[];
  make: CatalogOption | null;
  model: CatalogOption | null;
};

export async function getAdminVehicleCatalog(
  supabase: Awaited<ReturnType<typeof createClient>>,
  makeId?: string | string[],
  modelId?: string | string[]
): Promise<CatalogData | null> {
  const makes = await supabase.from("car_makes").select("id, name").order("name");
  if (makes.error) return null;

  const make = makes.data.find((option) => String(option.id) === makeId) ?? null;
  if (!make) {
    return { makes: makes.data, models: [], trims: [], make, model: null };
  }

  const models = await supabase.from("car_models").select("id, name").eq("make_id", make.id).order("name");
  if (models.error) return null;

  const model = models.data.find((option) => String(option.id) === modelId) ?? null;
  if (!model) {
    return { makes: makes.data, models: models.data, trims: [], make, model };
  }

  const trims = await supabase.from("car_trims").select("id, name").eq("model_id", model.id).order("name");
  if (trims.error) return null;

  return { makes: makes.data, models: models.data, trims: trims.data, make, model };
}
