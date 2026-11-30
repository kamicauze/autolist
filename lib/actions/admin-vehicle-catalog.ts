"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdminAction } from "@/lib/admin/guard";

const id = z.number().int().positive().max(2147483647);
const nameField = z.string().trim().min(1, "Enter a name.").max(120, "Use 120 characters or fewer.").regex(
  /[\p{L}\p{N}]/u,
  "Include at least one letter or number."
);
const fields = {
  id: id.optional(),
  name: nameField,
};

const catalogEntrySchema = z.discriminatedUnion("kind", [
  z.object({ ...fields, kind: z.literal("make"), name: nameField.min(2, "Use at least two characters.") }),
  z.object({ ...fields, kind: z.literal("model"), makeId: id }),
  z.object({ ...fields, kind: z.literal("trim"), modelId: id, name: nameField.regex(/^[^,]+$/, "Enter one trim name without commas.") }),
]);

export type CatalogEntryInput = z.input<typeof catalogEntrySchema>;

export async function saveVehicleCatalogEntry(
  input: CatalogEntryInput
): Promise<{ id: number } | { error: string }> {
  const admin = await requireAdminAction();
  if ("error" in admin) return admin;

  const parsed = catalogEntrySchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues.find((issue) => issue.path[0] === "name")?.message ??
        "Select a valid catalog entry and try again.",
    };
  }

  const entry = parsed.data;
  const name = entry.name.replace(/\s+/g, " ");
  const slug = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  const { supabase } = admin;
  let request;

  switch (entry.kind) {
    case "make": {
      const table = supabase.from("car_makes");
      request = entry.id !== undefined
        ? table.update({ name, slug }).eq("id", entry.id)
        : table.insert({ name, slug });
      break;
    }
    case "model": {
      const table = supabase.from("car_models");
      request = entry.id !== undefined
        ? table.update({ name, slug }).eq("id", entry.id).eq("make_id", entry.makeId)
        : table.insert({ make_id: entry.makeId, name, slug });
      break;
    }
    case "trim": {
      const table = supabase.from("car_trims");
      request = entry.id !== undefined
        ? table.update({ name }).eq("id", entry.id).eq("model_id", entry.modelId)
        : table.insert({ model_id: entry.modelId, name });
      break;
    }
  }

  const { data, error } = await request.select("id").maybeSingle<{ id: number }>();
  if (error?.code === "23505") {
    return { error: `A ${entry.kind} with that name already exists here.` };
  }
  if (error?.code === "23503" || (!error && !data)) {
    return { error: "This catalog entry is no longer available. Reload the page and try again." };
  }
  if (error || !data) {
    console.error("saveVehicleCatalogEntry failed", error?.code);
    return { error: "Unable to save this catalog entry. Try again." };
  }

  revalidatePath("/admin/vehicle-catalog");
  revalidatePath("/");
  revalidatePath("/search");
  return { id: data.id };
}
