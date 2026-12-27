"use client";

import React, { useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, FileText, Link2, Loader2, Unlink } from "lucide-react";
import type { GateDocumentAssignmentStatus, PendingGateLine } from "@bulog-wms/schema";
import { DocumentReferenceSelector } from "@/components/DocumentReferenceSelector";
import {
  TagihanDocumentModalShell,
  modalButton,
} from "@/components/finance/tagihan/documents/TagihanDocumentModalShell";
import { useDocumentAssignmentPreview, useGateQuickEdit } from "@/hooks/useGateQuickEdit";
import { formatGateDate } from "@/lib/gate-operation";

const STATUS: Record<GateDocumentAssignmentStatus, { label: string; className: string }> = {
  FULL: { label: "Terhubung", className: "text-emerald-600 dark:text-emerald-400" },
  PARTIAL: { label: "Sebagian", className: "text-amber-600 dark:text-amber-400" },
  SKIPPED: { label: "Dilewati", className: "text-slate-400" },
};

const qty = (value: number, uom?: string | null) => `${value.toLocaleString("id-ID")} ${uom ?? ""}`.trim();

interface AssignDocumentModalProps {
  lines: PendingGateLine[];
  uom: string;
  onClose: () => void;
  onDone: () => void;
}

/** Pick one ERP document for one or more gate lines and check the effect before saving */
export function AssignDocumentModal({ lines, uom, onClose, onDone }: AssignDocumentModalProps) {
  const [doc, setDoc] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const { assignDocument, unassignDocument } = useGateQuickEdit();
  const cargoUuids = useMemo(() => lines.map((l) => l.cargoUuid), [lines]);
  const { preview, error, isLoading } = useDocumentAssignmentPreview(doc?.uuid ?? null, cargoUuids);

  const cardType = lines[0].cardType;
  const totalQty = lines.reduce((sum, l) => sum + l.quantity, 0);
  const assignedLines = preview?.lines.filter((l) => l.assignedQty > 0) ?? [];
  const assignedQty = assignedLines.reduce((sum, l) => sum + l.assignedQty, 0);
  const incomplete = preview?.lines.filter((l) => l.status !== "FULL").length ?? 0;
  const assignedUuids = new Set(assignedLines.map((l) => l.cargoUuid));
  const replaced = lines.filter((l) => l.documentNumber && assignedUuids.has(l.cargoUuid)).length;
  const single = lines.length === 1 ? lines[0] : null;

  const run = async (action: () => Promise<string>) => {
    setSaving(true);
    try {
      toast.success(await action());
      onDone();
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Gagal menyimpan ref dokumen.");
      setSaving(false);
    }
  };

  const handleAssign = () =>
    run(async () => {
      const result = await assignDocument(doc.uuid, cargoUuids);
      const done = result.lines.filter((l) => l.assignedQty > 0).length;
      const rest = result.lines.filter((l) => l.status !== "FULL").length;
      return `${done} baris terhubung ke ${result.document.documentNumber}${
        rest > 0 ? `, ${rest} baris belum terhubung penuh` : ""
      }.`;
    });

  const handleUnassign = () =>
    run(async () => {
      await unassignDocument(single!.cargoUuid);
      return `${single!.documentNumber} dilepas dari ${single!.opNumber}.`;
    });

  return (
    <TagihanDocumentModalShell
      title={single ? `Ref Dokumen ${single.opNumber}` : `Assign Ref Dokumen ke ${lines.length} Baris`}
      subtitle={`Gate operation ${cardType === "IN" ? "Masuk" : "Keluar"} · total ${qty(totalQty, uom)}`}
      icon={<FileText className="h-4 w-4" />}
      steps={["Pilih Dokumen", "Periksa & Simpan"]}
      currentStep={doc ? 1 : 0}
      onClose={onClose}
      footer={
        <>
          {single?.documentNumber && (
            <button
              type="button"
              disabled={saving}
              onClick={handleUnassign}
              className="mr-auto px-3 py-2 rounded-xl text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20 inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <Unlink className="h-3.5 w-3.5" />
              Lepas {single.documentNumber}
            </button>
          )}
          <button type="button" disabled={saving} onClick={onClose} className={modalButton.secondary}>
            Batal
          </button>
          <button
            type="button"
            disabled={saving || isLoading || assignedLines.length === 0}
            onClick={handleAssign}
            className={modalButton.primary}
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
            Hubungkan{preview ? ` ${assignedLines.length} baris` : ""}
          </button>
        </>
      }
    >
      <div className="min-h-80 space-y-4 text-xs text-slate-600 dark:text-slate-300">
        <DocumentReferenceSelector
          value={doc?.id ?? null}
          cardType={cardType}
          onChange={setDoc}
          disabled={saving}
        />

        {!doc && (
          <p className="text-slate-500 dark:text-slate-400">
            Kalau sisa kuantitas dokumen tidak cukup untuk semua baris, tiket dengan tanggal terlama diisi lebih dulu.
            Hasilnya tampil di sini sebelum disimpan.
          </p>
        )}
        {doc && isLoading && <p className="py-6 text-center text-slate-500">Menghitung sisa kuantitas dokumen...</p>}
        {doc && !isLoading && error && (
          <p className="font-semibold text-red-600 dark:text-red-400">
            {error.response?.data?.message || "Gagal memeriksa dokumen."}
          </p>
        )}

        {doc && !isLoading && preview && (
          <>
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { label: "Akan terhubung", value: `${assignedLines.length} dari ${lines.length} baris`, note: qty(assignedQty, uom) },
                {
                  label: "Sisa dokumen sekarang",
                  value: preview.products[0] ? qty(preview.products[0].remainingBefore, uom) : "-",
                  note: preview.products[0] ? `dari ${qty(preview.products[0].documentQty, uom)}` : "Produk tidak ada di dokumen",
                },
                {
                  label: "Sisa setelah disimpan",
                  value: preview.products[0] ? qty(preview.products[0].remainingAfter, uom) : "-",
                  note: `Status dokumen: ${preview.document.state}`,
                },
              ].map((item) => (
                <div key={item.label} className="rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-3">
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">{item.label}</dt>
                  <dd className="mt-0.5 text-sm font-bold text-slate-800 dark:text-slate-100">{item.value}</dd>
                  <dd className="text-[11px] text-slate-500 dark:text-slate-400">{item.note}</dd>
                </div>
              ))}
            </dl>

            <ul className="space-y-1.5">
              {incomplete > 0 && (
                <Notice>{incomplete} baris tidak terhubung penuh. Sisanya tetap seperti sekarang; alasannya ada di daftar.</Notice>
              )}
              {replaced > 0 && <Notice>{replaced} baris sudah punya dokumen lain. Dokumen itu akan diganti.</Notice>}
              {preview.document.state === "done" && assignedLines.length > 0 && (
                <Notice>
                  Dokumen ini sudah done, jadi baris yang terhubung hilang dari daftar pending dan dihitung lewat dokumennya.
                </Notice>
              )}
            </ul>

            <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-[11px]">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Tiket</th>
                    <th className="px-3 py-2">Tanggal</th>
                    <th className="px-3 py-2 text-right">Kuantitas</th>
                    <th className="px-3 py-2 text-right">Terhubung</th>
                    <th className="px-3 py-2">Hasil</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {preview.lines.map((l) => (
                    <tr key={l.cargoUuid}>
                      <td className="px-3 py-2 font-mono font-bold text-slate-800 dark:text-slate-200">{l.opNumber}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatGateDate(l.createdAt)}</td>
                      <td className="px-3 py-2 text-right">{l.quantity.toLocaleString("id-ID")}</td>
                      <td className="px-3 py-2 text-right font-bold">{l.assignedQty.toLocaleString("id-ID")}</td>
                      <td className="px-3 py-2">
                        <span className={`font-bold ${STATUS[l.status].className}`}>{STATUS[l.status].label}</span>
                        {l.reason && <span className="block text-slate-500 dark:text-slate-400">{l.reason}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </TagihanDocumentModalShell>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
      <AlertTriangle className="h-3.5 w-3.5 mt-px shrink-0" />
      <span>{children}</span>
    </li>
  );
}
