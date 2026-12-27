"use client";

import React, { useState } from "react";
import { Check, Loader2, X } from "lucide-react";

interface EditableCellProps {
  type: "text" | "number" | "datetime-local";
  /** Value the editor starts with */
  value: string;
  label: string;
  /** null when the cell may be edited, otherwise why it may not */
  lockedReason: string | null;
  /** Shown under the input while editing */
  hint?: string;
  align?: "left" | "right";
  max?: string;
  maxLength?: number;
  /** Resolves true when saved; the editor stays open otherwise */
  onSave: (value: string) => Promise<boolean>;
  children: React.ReactNode;
}

export const editableCellClass =
  "rounded px-1 -mx-1 cursor-pointer select-none outline-none border-b border-dashed border-slate-300 dark:border-slate-600 hover:bg-blue-50 dark:hover:bg-blue-950/30 hover:border-blue-400 focus-visible:ring-2 focus-visible:ring-blue-500";

/** Table value that turns into an input on double click (or Enter when focused) */
export function EditableCell({
  type,
  value,
  label,
  lockedReason,
  hint,
  align = "left",
  max,
  maxLength,
  onSave,
  children,
}: EditableCellProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (lockedReason) return <div title={lockedReason}>{children}</div>;

  if (draft === null) {
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={`Ubah ${label}`}
        title={`Klik dua kali untuk mengubah ${label}`}
        className={`inline-block ${editableCellClass}`}
        onDoubleClick={() => setDraft(value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          setDraft(value);
        }}
      >
        {children}
      </div>
    );
  }

  const save = async () => {
    if (saving) return;
    if (draft === value) {
      setDraft(null);
      return;
    }
    setSaving(true);
    const saved = await onSave(draft);
    setSaving(false);
    if (saved) setDraft(null);
  };

  return (
    <div className={`space-y-1 font-normal ${align === "right" ? "text-right" : ""}`}>
      <div className="inline-flex items-center gap-1">
        <input
          autoFocus
          type={type}
          aria-label={label}
          value={draft}
          max={max}
          maxLength={maxLength}
          min={type === "number" ? 0 : undefined}
          step={type === "number" ? "any" : undefined}
          disabled={saving}
          onFocus={(e) => type !== "datetime-local" && e.target.select()}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              save();
            }
            if (e.key === "Escape") setDraft(null);
          }}
          className={`bg-white dark:bg-slate-800 border border-blue-400 text-slate-800 dark:text-slate-100 rounded-md px-2 py-1 text-[11px] focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${
            type === "number" ? "w-28 text-right" : "w-44"
          }`}
        />
        <button
          type="button"
          onClick={save}
          disabled={saving}
          aria-label="Simpan"
          title="Simpan (Enter)"
          className="p-1 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={() => setDraft(null)}
          disabled={saving}
          aria-label="Batal"
          title="Batal (Esc)"
          className="p-1 rounded text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {hint && <p className={`${align === "right" ? "ml-auto " : ""}w-56 whitespace-normal text-[10px] leading-snug text-amber-600 dark:text-amber-400`}>{hint}</p>}
    </div>
  );
}
