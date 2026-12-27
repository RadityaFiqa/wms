"use client";

import React from "react";
import { Plus, SplitSquareVertical, Trash2 } from "lucide-react";
import { costComponentSubtotal, formatRupiah } from "@bulog-wms/schema";
import { formatQuantity } from "@/lib/quantity";

export interface CostComponentRow {
  /** React key */
  key: string;
  name: string;
  quantity: number;
  costPerUnit: number;
}

interface TagihanCostComponentsProps {
  tagihanType: string;
  components: CostComponentRow[];
  onChange: (components: CostComponentRow[]) => void;
  /** Billed kg per direction, used to prefill new parts */
  outKg: number;
  inKg: number;
  readOnly: boolean;
}

const inputClass =
  "w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-emerald-500";

/** Cost split of a Rebagging/Reproses Tagihan; its sum becomes the Tagihan total */
export function TagihanCostComponents({
  tagihanType,
  components,
  onChange,
  outKg,
  inKg,
  readOnly,
}: TagihanCostComponentsProps) {
  const total = components.reduce((sum, c) => sum + costComponentSubtotal(c.quantity, c.costPerUnit), 0);
  const input = outKg || inKg;
  // The result (IN) is what gets loaded out again
  const presets = [
    { name: "Unloading", quantity: input },
    { name: tagihanType === "REBAGGING" ? "Rebagging" : "Reproses", quantity: input },
    { name: "Loading", quantity: inKg || input },
  ].filter((p) => !components.some((c) => c.name.trim().toLowerCase() === p.name.toLowerCase()));

  const add = (name: string, quantity: number) =>
    onChange([
      ...components,
      { key: `${Date.now()}-${components.length}`, name, quantity: Math.round(quantity * 1000) / 1000, costPerUnit: 0 },
    ]);
  const update = (key: string, patch: Partial<CostComponentRow>) =>
    onChange(components.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800">
        <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <SplitSquareVertical className="h-5 w-5 text-emerald-600" />
          Susunan Biaya
        </h4>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          {components.length > 0
            ? "Jumlah seluruh bagian menjadi total tagihan. Setiap bagian menjadi satu kolom di Tanda Terima."
            : "Belum dipecah. Total tagihan mengikuti Tagihan Summary."}
        </p>
      </div>

      {components.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[640px]">
            <thead className="bg-slate-50 dark:bg-slate-800/40 text-[10px] uppercase font-bold text-slate-400">
              <tr>
                <th className="px-6 py-3">Bagian</th>
                <th className="px-3 py-3 text-right w-40">Kuantum (Kg)</th>
                <th className="px-3 py-3 text-right w-36">Tarif / Kg (Rp)</th>
                <th className="px-6 py-3 text-right w-44">Subtotal</th>
                {!readOnly && <th className="pr-6 py-3 w-10" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {components.map((c) => (
                <tr key={c.key}>
                  <td className="px-6 py-2.5 font-semibold text-slate-800 dark:text-slate-100">
                    {readOnly ? (
                      c.name
                    ) : (
                      <input
                        type="text"
                        aria-label="Nama bagian"
                        placeholder="Nama bagian"
                        maxLength={100}
                        value={c.name}
                        onChange={(e) => update(c.key, { name: e.target.value })}
                        className={inputClass}
                      />
                    )}
                  </td>
                  {(["quantity", "costPerUnit"] as const).map((field) => (
                    <td key={field} className="px-3 py-2.5 text-right font-mono">
                      {readOnly ? (
                        formatQuantity(c[field])
                      ) : (
                        <input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={`${field === "quantity" ? "Kuantum" : "Tarif per Kg"} ${c.name}`}
                          placeholder="0"
                          value={c[field] || ""}
                          onChange={(e) => update(c.key, { [field]: Math.max(0, Number(e.target.value) || 0) })}
                          className={`${inputClass} text-right font-mono`}
                        />
                      )}
                    </td>
                  ))}
                  <td className="px-6 py-2.5 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {formatRupiah(costComponentSubtotal(c.quantity, c.costPerUnit))}
                  </td>
                  {!readOnly && (
                    <td className="pr-6 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onChange(components.filter((x) => x.key !== c.key))}
                        aria-label={`Hapus bagian ${c.name}`}
                        className="text-red-600 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 dark:bg-slate-800/40">
              <tr>
                <td colSpan={3} className="px-6 py-3 font-bold text-slate-700 dark:text-slate-300">
                  Total Tagihan
                </td>
                <td className="px-6 py-3 text-right font-mono font-black text-emerald-600 dark:text-emerald-400">
                  {formatRupiah(total)}
                </td>
                {!readOnly && <td />}
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {!readOnly && (
        <div className="px-6 py-3 flex flex-wrap items-center gap-2 border-t border-slate-100 dark:border-slate-800">
          {[...presets, { name: "", quantity: input }].map((p) => (
            <button
              key={p.name || "other"}
              type="button"
              onClick={() => add(p.name, p.quantity)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> {p.name || "Bagian lain"}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
