import React from "react";
import Link from "next/link";
import { ExternalLink, Info } from "lucide-react";
import type { GateDocumentAdjustment } from "@bulog-wms/schema";
import { formatGateDate } from "@/lib/gate-operation";
import { formatQuantity, formatSignedQuantity } from "@/lib/quantity";

/** Done ERP documents of one location whose quantity differs from the gate */
export function ClientAdjustmentsTable({ adjustments, uom }: { adjustments: GateDocumentAdjustment[]; uom: string }) {
  return (
    <div className="border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
      <div className="bg-slate-100/50 dark:bg-slate-800/40 px-4 py-2.5 border-b border-slate-200 dark:border-slate-700/80 space-y-1.5">
        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
          Dokumen ERP Selesai dengan Selisih
        </span>
        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-blue-500" />
          Dokumennya sudah done, tetapi kuantitas di ERP berbeda dengan yang tercatat lewat gerbang. Kalau barangnya sudah
          lewat gerbang, lengkapi muatannya di detail tiket.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[11px]">
          <thead>
            <tr className="border-b border-slate-100 dark:border-slate-700/80 text-[9px] font-bold text-slate-450 dark:text-slate-500 uppercase tracking-wider">
              <th className="px-4 py-2">Nomor Dokumen</th>
              <th className="px-4 py-2">Tiket Gate Operation</th>
              <th className="px-4 py-2 text-center">Tipe</th>
              <th className="px-4 py-2 text-right">ERP Qty</th>
              <th className="px-4 py-2 text-right">Lewat Gerbang</th>
              <th className="px-4 py-2 text-right">Adjustment Lokasi Ini</th>
              <th className="px-4 py-2 text-center">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {adjustments.map((a) => (
              <tr key={a.documentUuid} className="bg-white dark:bg-slate-900/10 text-slate-700 dark:text-slate-300">
                <td className="px-4 py-2 font-mono font-bold whitespace-nowrap">{a.documentNumber}</td>
                <td className="px-4 py-2 space-y-1">
                  {a.tickets.map((t) => (
                    <div key={t.uuid} className="whitespace-nowrap">
                      <Link
                        href={`/gate-operations/${t.uuid}`}
                        className="font-mono font-bold text-blue-600 dark:text-blue-400 hover:underline"
                        title="Lihat Detail Operasi"
                      >
                        {t.opNumber}
                      </Link>
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                        {formatGateDate(t.createdAt)}, {t.status}
                      </span>
                    </div>
                  ))}
                  {a.tickets.length === 0 && "-"}
                </td>
                <td className="px-4 py-2 text-center">{a.cardType === "IN" ? "Masuk" : "Keluar"}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  {formatQuantity(a.erpQty)} {uom}
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  {formatQuantity(a.gateQty)} {uom}
                </td>
                <td
                  className={`px-4 py-2 text-right font-bold whitespace-nowrap ${
                    a.adjustmentQty > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"
                  }`}
                >
                  {formatSignedQuantity(a.adjustmentQty)} {uom}
                </td>
                <td className="px-4 py-2 text-center">
                  <Link
                    href={`/erp-documents/${a.documentUuid}`}
                    className="inline-flex items-center justify-center p-1 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 rounded-lg transition"
                    title="Lihat Dokumen ERP"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
