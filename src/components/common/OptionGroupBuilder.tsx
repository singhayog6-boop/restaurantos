/**
 * OptionGroupBuilder — Menu Catalog helper for dish variants / choices.
 *
 * Lets an owner add as many variant groups as they want (e.g. "Cooking Style",
 * "Size"), and inside each group add any number of options with an individual
 * price edit. Each choice price is stored in paise (minor units) exactly like
 * the server expects, and a choice with no name is dropped on save.
 *
 * QR menu behaviour: a dish with at least one saved group shows the "Choose"
 * button and opens the customize sheet with the per-choice prices.
 */

import { Plus, Trash2, X } from 'lucide-react';

export type OptionChoiceDraft = { name: string; priceMinor: number };
export type OptionGroupDraft = {
  name: string;
  required: boolean;
  choices: OptionChoiceDraft[];
};

interface OptionGroupBuilderProps {
  groups: OptionGroupDraft[];
  onChange: (groups: OptionGroupDraft[]) => void;
}

export function OptionGroupBuilder({ groups, onChange }: OptionGroupBuilderProps) {
  const updateGroup = (index: number, patch: Partial<OptionGroupDraft>) =>
    onChange(groups.map((group, i) => (i === index ? { ...group, ...patch } : group)));
  const removeGroup = (index: number) => onChange(groups.filter((_, i) => i !== index));
  const addGroup = () =>
    onChange([...groups, { name: '', required: false, choices: [{ name: '', priceMinor: 0 }] }]);
  const updateChoice = (gi: number, ci: number, patch: Partial<OptionChoiceDraft>) =>
    onChange(
      groups.map((group, i) =>
        i === gi
          ? { ...group, choices: group.choices.map((choice, j) => (j === ci ? { ...choice, ...patch } : choice)) }
          : group
      )
    );
  const removeChoice = (gi: number, ci: number) =>
    onChange(
      groups.map((group, i) =>
        i === gi ? { ...group, choices: group.choices.filter((_, j) => j !== ci) } : group
      )
    );
  const addChoice = (gi: number) =>
    onChange(
      groups.map((group, i) =>
        i === gi ? { ...group, choices: [...group.choices, { name: '', priceMinor: 0 }] } : group
      )
    );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label className="block font-semibold text-neutral-700">Variants / Choices (optional)</label>
        <button
          type="button"
          onClick={addGroup}
          className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" /> Add variant group
        </button>
      </div>
      <p className="-mt-2 text-[11px] text-neutral-500">
        Each group (e.g. Cooking Style, Size) becomes a choice list in the QR menu “Choose” sheet.
        Prices are the extra charge (₹) added on top of the dish price. Leave empty for a simple dish.
      </p>

      {groups.length === 0 && (
        <p className="rounded-lg border border-dashed border-neutral-200 bg-neutral-50 px-3 py-3 text-[11px] text-neutral-400">
          No variants yet — guests will add this dish straight to their cart.
        </p>
      )}

      {groups.map((group, gi) => (
        <div key={gi} className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={group.name}
              onChange={(e) => updateGroup(gi, { name: e.target.value })}
              placeholder={`Variant group name (e.g. ${gi === 0 ? 'Cooking Style' : 'Size'})`}
              className="min-w-0 flex-1 px-3 py-2 bg-white border border-neutral-200 rounded-lg text-sm font-semibold"
            />
            <button
              type="button"
              onClick={() => removeGroup(gi)}
              aria-label={`Remove variant group ${group.name || gi + 1}`}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-neutral-200 bg-white text-rose-500 hover:text-rose-700 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-1.5">
            {group.choices.map((choice, ci) => (
              <div key={ci} className="flex items-center gap-2">
                <input
                  type="text"
                  value={choice.name}
                  onChange={(e) => updateChoice(gi, ci, { name: e.target.value })}
                  placeholder={`Option ${ci + 1} name (e.g. ${ci === 0 ? 'Steamed' : 'Pan Fried'})`}
                  className="min-w-0 flex-1 px-3 py-2 bg-white border border-neutral-200 rounded-lg text-sm"
                />
                <div className="flex shrink-0 items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2">
                  <span className="text-[11px] text-neutral-500">+₹</span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={choice.priceMinor / 100}
                    onChange={(e) =>
                      updateChoice(gi, ci, {
                        priceMinor: Math.max(0, Math.round(Number(e.target.value) * 100) || 0),
                      })
                    }
                    aria-label={`Extra price for ${choice.name || `option ${ci + 1}`}`}
                    className="w-16 bg-transparent py-2 text-sm font-mono outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => removeChoice(gi, ci)}
                  aria-label={`Remove option ${choice.name || ci + 1}`}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-neutral-200 bg-white text-neutral-400 hover:text-rose-600 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => addChoice(gi)}
            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> Add option
          </button>
        </div>
      ))}
    </div>
  );
}
