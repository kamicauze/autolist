"use client";

import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  saveVehicleCatalogEntry,
  type CatalogEntryInput,
} from "@/lib/actions/admin-vehicle-catalog";
import type { getAdminVehicleCatalog } from "@/lib/data/admin-vehicle-catalog";
import {
  AdminSectionCard,
  adminGhostButtonClass,
  adminInputClass,
  adminPrimaryButtonClass,
} from "@/components/admin/admin-ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Catalog = NonNullable<Awaited<ReturnType<typeof getAdminVehicleCatalog>>>;
type CatalogOption = Catalog["makes"][number];
type EntryKind = CatalogEntryInput["kind"];

const disabledButtonClass = "disabled:cursor-not-allowed disabled:opacity-50";

function CatalogSection({
  kind,
  options,
  selected,
  pending,
  hint,
  onSelect,
  onEdit,
}: {
  kind: EntryKind;
  options: CatalogOption[];
  selected: CatalogOption | null;
  pending: boolean;
  hint?: string;
  onSelect: (id: string) => void;
  onEdit: (kind: EntryKind, entry: CatalogOption | null, trigger: HTMLButtonElement) => void;
}) {
  const fieldId = useId();
  const title = kind[0].toUpperCase() + kind.slice(1);
  return (
    <AdminSectionCard title={`${title}s`} description={hint} bodyClassName="space-y-4">
      <div className="space-y-2">
        <label htmlFor={fieldId} className="block text-sm font-medium">
          {title}
        </label>
        <select
          id={fieldId}
          className={adminInputClass}
          value={selected?.id ?? ""}
          onChange={(event) => onSelect(event.currentTarget.value)}
          disabled={pending || options.length === 0}
        >
          <option value="">{options.length === 0 ? `No ${kind}s` : `Select a ${kind}`}</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>{option.name}</option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={cn(adminPrimaryButtonClass, disabledButtonClass)}
          disabled={pending || !!hint}
          onClick={(event) => onEdit(kind, null, event.currentTarget)}
        >
          Add {kind}
        </button>
        <button
          type="button"
          className={cn(adminGhostButtonClass, disabledButtonClass)}
          disabled={pending || !selected}
          onClick={(event) => onEdit(kind, selected, event.currentTarget)}
        >
          Edit {kind}
        </button>
      </div>
    </AdminSectionCard>
  );
}

export function AdminVehicleCatalog({ catalog }: { catalog: Catalog }) {
  const { makes, models, trims, make, model } = catalog;
  const router = useRouter();
  const nameId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [pending, startTransition] = useTransition();
  const [trimId, setTrimId] = useState("");
  const [editor, setEditor] = useState<{ kind: EntryKind; entry: CatalogOption | null } | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const trim = trims.find((option) => String(option.id) === trimId) ?? null;

  function selectCatalog(makeId: string, modelId = "") {
    const query = new URLSearchParams();
    if (makeId) query.set("make", makeId);
    if (modelId) query.set("model", modelId);
    router.push(query.size ? `/admin/vehicle-catalog?${query}` : "/admin/vehicle-catalog", {
      scroll: false,
    });
  }

  function openEditor(kind: EntryKind, entry: CatalogOption | null, trigger: HTMLButtonElement) {
    triggerRef.current = trigger;
    setName(entry?.name ?? "");
    setError("");
    setFeedback("");
    setEditor({ kind, entry });
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending) return;

    const { kind, entry } = editor;
    const fields = { id: entry?.id, name };
    let input: CatalogEntryInput;
    if (kind === "make") {
      input = { ...fields, kind };
    } else if (kind === "model" && make) {
      input = { ...fields, kind, makeId: make.id };
    } else if (kind === "trim" && model) {
      input = { ...fields, kind, modelId: model.id };
    } else {
      setError("Select the parent entry and try again.");
      return;
    }

    setError("");
    startTransition(async () => {
      try {
        const result = await saveVehicleCatalogEntry(input);
        if ("error" in result) {
          setError(result.error);
          return;
        }

        setFeedback(`${kind[0].toUpperCase() + kind.slice(1)} ${entry ? "updated" : "added"}.`);
        setEditor(null);
        if (!entry) {
          if (kind === "make") selectCatalog(String(result.id));
          if (kind === "model" && make) selectCatalog(String(make.id), String(result.id));
          if (kind === "trim") setTrimId(String(result.id));
        }
      } catch {
        setError("Unable to save this catalog entry. Try again.");
      }
    });
  }

  return (
    <>
      <div className="grid items-start gap-4 lg:grid-cols-3" aria-busy={pending}>
        <CatalogSection
          kind="make"
          options={makes}
          selected={make}
          pending={pending}
          onSelect={(id) => startTransition(() => selectCatalog(id))}
          onEdit={openEditor}
        />
        <CatalogSection
          kind="model"
          options={models}
          selected={model}
          pending={pending}
          hint={make ? undefined : "Select a make to manage its models."}
          onSelect={(id) => {
            if (make) startTransition(() => selectCatalog(String(make.id), id));
          }}
          onEdit={openEditor}
        />
        <CatalogSection
          kind="trim"
          options={trims}
          selected={trim}
          pending={pending}
          hint={model ? undefined : "Select a model to manage its trims."}
          onSelect={setTrimId}
          onEdit={openEditor}
        />
      </div>
      <p role="status" className="text-sm text-emerald-700">{feedback}</p>

      <Dialog open={editor !== null} onOpenChange={(open) => {
        if (!open && !pending) setEditor(null);
      }}>
        <DialogContent onCloseAutoFocus={(event) => {
          if (triggerRef.current) {
            event.preventDefault();
            triggerRef.current.focus();
          }
        }}>
          {editor && (
            <form onSubmit={save} className="space-y-4">
              <DialogHeader>
                <DialogTitle>{editor.entry ? "Edit" : "Add"} {editor.kind}</DialogTitle>
                <DialogDescription>
                  {editor.entry
                    ? "This changes the catalog option. Existing listings keep their saved names."
                    : "This option will appear in the listing form."}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <label htmlFor={nameId} className="block text-sm font-medium">Name</label>
                <input
                  id={nameId}
                  className={adminInputClass}
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                  maxLength={120}
                  disabled={pending}
                  required
                />
              </div>
              {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
              <DialogFooter>
                <button
                  type="button"
                  className={cn(adminGhostButtonClass, disabledButtonClass)}
                  onClick={() => setEditor(null)}
                  disabled={pending}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={cn(adminPrimaryButtonClass, disabledButtonClass)}
                  disabled={pending}
                >
                  {pending ? "Saving…" : "Save"}
                </button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
