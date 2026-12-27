"use client";

import React, { useMemo } from "react";
import { Boxes, RotateCcw, Trash2 } from "lucide-react";
import { formatQuantity, getSecondaryQty, getSecondaryUnit } from "@/lib/quantity";

interface TagihanCommodityTableProps {
  docs: any[];
  excludedItemUuids: string[];
  onToggleItem: (itemUuid: string) => void;
  readOnly: boolean;
}

/** Every commodity of the linked IN/OUT documents; excluded ones are not billed */
export function TagihanCommodityTable({ docs, excludedItemUuids, onToggleItem, readOnly }: TagihanCommodityTableProps) {
  const rows = useMemo(
    () =>
      docs
        .flatMap((doc) =>
          (doc.items || []).map((item: any) => {
            const quantity = Number(item.quantity || item.productQty || 0);
            return {
              uuid: item.uuid as string,
              documentNumber: doc.documentNumber as string,
              isOut: (doc.pickingTypeCode || "").toLowerCase() === "outgoing",
              productName: item.productName as string,
              uom: item.uom as string,
              quantity,
              secondaryQty: getSecondaryQty(quantity, item.uom),
              secondaryUnit: getSecondaryUnit(item.uom),
            };
          }),
        )
        .sort((a, b) => Number(b.isOut) - Number(a.isOut) || a.documentNumber.localeCompare(b.documentNumber)),
    [docs],
  );
  const excludedCount = rows.filter((r) => excludedItemUuids.includes(r.uuid)).length;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <Boxes className="h-5 w-5 text-emerald-600" />
          Komoditas Terkait
        </h4>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {rows.length - excludedCount} dari {rows.length} komoditas ditagihkan
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs min-w-[700px]">
          <thead className="bg-slate-50 dark:bg-slate-800/40 text-[10px] uppercase font-bold text-slate-400">
            <tr>
              <th className="px-6 py-3">Dokumen</th>
              <th className="px-3 py-3">Jenis</th>
              <th className="px-3 py-3">Komoditas</th>
              <th className="px-3 py-3 text-right">Qty</th>
              <th className="px-3 py-3 text-right">Kuantum</th>
              {!readOnly && <th className="px-6 py-3 text-right">Aksi</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 && (
              <tr>
                <td colSpan={readOnly ? 5 : 6} className="px-6 py-8 text-center text-slate-400">
                  Belum ada komoditas dari dokumen ERP terkait.
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const excluded = excludedItemUuids.includes(r.uuid);
              const muted = excluded ? "line-through text-slate-400" : "text-slate-800 dark:text-slate-100";
              return (
                <tr key={r.uuid} className={excluded ? "bg-slate-50/70 dark:bg-slate-800/20" : ""}>
                  <td className="px-6 py-3 font-mono text-slate-500 whitespace-nowrap">{r.documentNumber}</td>
                  <td className="px-3 py-3 font-bold text-slate-600 dark:text-slate-300">{r.isOut ? "OUT" : "IN"}</td>
                  <td className="px-3 py-3">
                    <span className={`font-semibold ${muted}`}>{r.productName}</span>
                    {excluded && <span className="ml-2 text-[10px] font-bold text-amber-600">Tidak ditagihkan</span>}
                  </td>
                  <td className={`px-3 py-3 text-right font-mono whitespace-nowrap ${muted}`}>
                    {formatQuantity(r.quantity)} {r.uom}
                  </td>
                  <td className={`px-3 py-3 text-right font-mono font-bold whitespace-nowrap ${muted}`}>
                    {formatQuantity(r.secondaryQty)} {r.secondaryUnit}
                  </td>
                  {!readOnly && (
                    <td className="px-6 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => onToggleItem(r.uuid)}
                        aria-label={`${excluded ? "Kembalikan" : "Hapus"} ${r.productName} (${r.documentNumber})`}
                        className={`inline-flex items-center gap-1 font-bold cursor-pointer ${
                          excluded ? "text-emerald-600 hover:text-emerald-700" : "text-red-600 hover:text-red-700"
                        }`}
                      >
                        {excluded ? <RotateCcw className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                        {excluded ? "Kembalikan" : "Hapus"}
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
