"use client";

import React, { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AlertTriangle, ExternalLink, Info, Link2, Lock } from "lucide-react";
import type { PendingGateLine } from "@bulog-wms/schema";
import { AssignDocumentModal } from "@/components/reconciliation/AssignDocumentModal";
import { EditableCell, editableCellClass } from "@/components/reconciliation/EditableCell";
import { useGateQuickEdit } from "@/hooks/useGateQuickEdit";
import { toDateTimeLocal } from "@/lib/datetime-local";
import { formatGateDate } from "@/lib/gate-operation";
import { formatSecondaryQty } from "@/lib/quantity";
import { useAuthStore } from "@/store/auth";

const EDITOR_ROLES = ["SUPER_ADMIN", "WAREHOUSE_ADMIN"];
const CARD_LABEL = { IN: "Masuk", OUT: "Keluar" } as const;

interface PendingGateOperationsTableProps {
  lines: PendingGateLine[];
  uom: string;
}

/** Pending gate operations of one location, editable in place */
export function PendingGateOperationsTable({ lines, uom }: PendingGateOperationsTableProps) {
  const role = useAuthStore((s) => s.user?.role);
  const canEdit = !!role && EDITOR_ROLES.includes(role);
  const { updateDetails, updateQuantity } = useGateQuickEdit();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assigning, setAssigning] = useState<PendingGateLine[] | null>(null);

  const isLocked = (line: PendingGateLine) => line.status !== "PENDING";
  const lockedReason = (line: PendingGateLine) => {
    if (isLocked(line)) return `Tiket sudah ${line.status} dan tidak dapat diubah`;
    return canEdit ? null : "Hanya Admin yang dapat mengubah gate operation";
  };

  const selectable = canEdit ? lines.filter((l) => !isLocked(l)) : [];
  // Derived from the current lines, so rows that left the list are not counted
  const selectedLines = selectable.filter((l) => selected.has(l.cargoUuid));
  const allSelected = selectable.length > 0 && selectedLines.length === selectable.length;
  const withoutDocument = lines.filter((l) => !l.documentNumber).length;

  const toggle = (uuid: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(uuid)) next.add(uuid);
      return next;
    });

  const save = async (action: () => Promise<void>, message: string) => {
    try {
      await action();
      toast.success(message);
      return true;
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Gagal menyimpan perubahan.");
      return false;
    }
  };

  const saveDate = async (line: PendingGateLine, value: string) => {
    const date = new Date(value);
    if (isNaN(date.getTime())) {
      toast.error("Tanggal tidak valid.");
      return false;
    }
    return save(
      () => updateDetails(line.uuid, { createdAt: date.toISOString() }),
      `Tanggal ${line.opNumber} diperbarui.`,
    );
  };

  const saveQuantity = async (line: PendingGateLine, value: string) => {
    const quantity = Number(value);
    if (!(quantity > 0)) {
      toast.error("Kuantitas harus lebih besar dari 0.");
      return false;
    }
    return save(
      () => updateQuantity(line.cargoUuid, quantity),
      `Kuantitas ${line.opNumber} diperbarui.`,
    );
  };

  return (
    <div className="border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
      <div className="bg-slate-100/50 dark:bg-slate-800/40 px-4 py-2.5 border-b border-slate-200 dark:border-slate-700/80 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
            Pending Gate Operations yang Mempengaruhi Lokasi Ini
          </span>
          {withoutDocument > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5" />
              {withoutDocument} dari {lines.length} baris belum ada dokumen
            </span>
          )}
        </div>
        <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-blue-500" />
          <span>
            Barang ini sudah melewati gerbang tetapi belum mengubah stok ERP, karena belum terhubung ke dokumen atau
            dokumennya belum done. Setelah dokumennya done, baris hilang dari daftar ini.
            {canEdit && (
              <>
                {" "}
                <strong>Klik dua kali</strong> tanggal, client, ref dokumen, atau kuantitas untuk mengubahnya. Tanggal dan
                client berlaku untuk seluruh tiket.
              </>
            )}
          </span>
        </p>
      </div>

      {selectedLines.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-700/80 bg-blue-50 dark:bg-blue-950/30 text-[11px] text-blue-800 dark:text-blue-300">
          <span className="font-semibold mr-auto">{selectedLines.length} baris dipilih</span>
          {(["IN", "OUT"] as const).map((type) => {
            const group = selectedLines.filter((l) => l.cardType === type);
            if (group.length === 0) return null;
            const total = group.reduce((sum, l) => sum + l.quantity, 0);
            return (
              <button
                key={type}
                type="button"
                onClick={() => setAssigning(group)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold text-white bg-blue-600 hover:bg-blue-700 transition cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5" />
                Assign dokumen {CARD_LABEL[type]} ({group.length} baris, {total.toLocaleString("id-ID")} {uom})
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="px-2 py-1.5 rounded-lg font-semibold hover:bg-blue-100 dark:hover:bg-blue-900/40 transition cursor-pointer"
          >
            Batal pilih
          </button>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-[11px]">
          <thead>
            <tr className="bg-slate-50/10 border-b border-slate-100 dark:border-slate-700/80 text-[9px] font-bold text-slate-450 dark:text-slate-500 uppercase tracking-wider">
              {canEdit && (
                <th className="pl-4 py-2 whitespace-nowrap">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      disabled={selectable.length === 0}
                      ref={(el) => {
                        if (el) el.indeterminate = selectedLines.length > 0 && !allSelected;
                      }}
                      onChange={() =>
                        setSelected(allSelected ? new Set() : new Set(selectable.map((l) => l.cargoUuid)))
                      }
                      className="h-3.5 w-3.5 accent-blue-600 cursor-pointer"
                    />
                    Pilih Semua
                  </label>
                </th>
              )}
              <th className="px-4 py-2">Nomor Tiket</th>
              <th className="px-4 py-2">Tanggal</th>
              <th className="px-4 py-2 text-center">Tipe</th>
              <th className="px-4 py-2">Client / Partner</th>
              <th className="px-4 py-2">Ref Dokumen (State)</th>
              <th className="px-4 py-2 text-right">Kuantitas</th>
              <th className="px-4 py-2 text-center">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {lines.map((line) => {
              const locked = lockedReason(line);
              const sign = line.cardType === "IN" ? "+" : "-";
              return (
                <tr
                  key={line.cargoUuid}
                  className={`dark:hover:bg-slate-800/20 ${
                    selected.has(line.cargoUuid) && !locked
                      ? "bg-blue-50/60 dark:bg-blue-950/20"
                      : "bg-white dark:bg-slate-900/10"
                  }`}
                >
                  {canEdit && (
                    <td className="pl-4 py-2">
                      {locked ? (
                        <span title={locked}>
                          <Lock className="h-3.5 w-3.5 text-slate-400" aria-label={locked} />
                        </span>
                      ) : (
                        <input
                          type="checkbox"
                          aria-label={`Pilih ${line.opNumber}`}
                          checked={selected.has(line.cargoUuid)}
                          onChange={() => toggle(line.cargoUuid)}
                          className="h-3.5 w-3.5 accent-blue-600 cursor-pointer"
                        />
                      )}
                    </td>
                  )}
                  <td className="px-4 py-2 whitespace-nowrap font-mono font-bold text-slate-800 dark:text-slate-300">
                    {line.opNumber}
                    {isLocked(line) && (
                      <span className="block font-sans text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                        {line.status}, terkunci
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap text-slate-700 dark:text-slate-350">
                    <EditableCell
                      type="datetime-local"
                      label="tanggal"
                      value={toDateTimeLocal(line.createdAt)}
                      max={toDateTimeLocal(new Date())}
                      lockedReason={locked}
                      hint="Laporan, stock opname, dan surat jalan ikut memakai tanggal ini. Nomor tiket tidak berubah."
                      onSave={(value) => saveDate(line, value)}
                    >
                      {formatGateDate(line.createdAt)}
                    </EditableCell>
                  </td>
                  <td className="px-4 py-2 text-center">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ${
                        line.cardType === "IN"
                          ? "bg-emerald-50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-400"
                          : "bg-red-50 dark:bg-red-950/20 text-red-700 dark:text-red-400"
                      }`}
                    >
                      {CARD_LABEL[line.cardType]}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-slate-700 dark:text-slate-350">
                    <EditableCell
                      type="text"
                      label="client"
                      value={line.clientPartner === "-" ? "" : line.clientPartner}
                      maxLength={255}
                      lockedReason={locked}
                      onSave={(value) =>
                        save(
                          () => updateDetails(line.uuid, { clientPartner: value.trim() || null }),
                          `Client ${line.opNumber} diperbarui.`,
                        )
                      }
                    >
                      {line.clientPartner}
                    </EditableCell>
                  </td>
                  <td className="px-4 py-2">
                    <div
                      {...(locked
                        ? { title: locked }
                        : {
                            role: "button",
                            tabIndex: 0,
                            "aria-label": "Ubah ref dokumen",
                            title: "Klik dua kali untuk mengubah ref dokumen",
                            className: `inline-block ${editableCellClass}`,
                            onDoubleClick: () => setAssigning([line]),
                            onKeyDown: (e: React.KeyboardEvent) => {
                              if (e.key === "Enter") setAssigning([line]);
                            },
                          })}
                    >
                      {line.documentNumber ? (
                        <>
                          <span className="font-mono text-[10px] bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-slate-200/50 dark:border-slate-700/50">
                            {line.documentNumber}
                          </span>
                          {line.documentState && (
                            <span className="ml-1 text-[9px] font-semibold text-amber-600 dark:text-amber-500 uppercase">
                              ({line.documentState})
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          <span className="font-semibold text-amber-700 dark:text-amber-400">Belum ada dokumen</span>
                          {line.primaryDocumentNumber && (
                            <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                              Dokumen utama tiket: {line.primaryDocumentNumber}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                  <td
                    className={`px-4 py-2 text-right font-bold ${
                      line.cardType === "IN" ? "text-emerald-600 dark:text-emerald-400" : "text-red-655 dark:text-red-400"
                    }`}
                  >
                    <EditableCell
                      type="number"
                      label="kuantitas"
                      value={String(line.quantity)}
                      align="right"
                      lockedReason={locked}
                      hint={line.documentNumber ? "Tidak boleh melebihi sisa kuantitas dokumen ERP." : undefined}
                      onSave={(value) => saveQuantity(line, value)}
                    >
                      <div>
                        {sign}
                        {line.quantity.toLocaleString("id-ID")}{" "}
                        <span className="text-slate-400 font-normal text-[9px]">{uom}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                        {sign}
                        {formatSecondaryQty(line.quantity, uom)}
                      </div>
                    </EditableCell>
                  </td>
                  <td className="px-4 py-2 text-center">
                    <Link
                      href={`/gate-operations/${line.uuid}`}
                      className="inline-flex items-center justify-center p-1 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 rounded-lg transition"
                      title="Lihat Detail Operasi"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {assigning && (
        <AssignDocumentModal
          lines={assigning}
          uom={uom}
          onClose={() => setAssigning(null)}
          onDone={() => {
            setAssigning(null);
            setSelected(new Set());
          }}
        />
      )}
    </div>
  );
}
