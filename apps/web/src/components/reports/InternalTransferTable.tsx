"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  ChevronRight,
  ChevronsUpDown,
  FileText,
  Layers,
} from "lucide-react";
import type { InternalTransferKind, InternalTransferRow } from "@bulog-wms/schema";
import {
  formatQuantity,
  formatSecondaryQty,
  getSecondaryQty,
  getSecondaryUnit,
} from "@/lib/quantity";

export type InternalKindFilter = "ALL" | InternalTransferKind;

const KIND_LABEL: Record<InternalTransferKind, string> = {
  STACK: "Antar Tumpukan",
  OTHER: "Internal Lain (CT/CR)",
};

interface DocumentGroup {
  documentUuid: string;
  documentNumber: string;
  origin: string | null;
  date: string;
  kind: InternalTransferKind;
  documentSource: string | null;
  documentDestination: string | null;
  quantity: number;
  lines: InternalTransferRow[];
}

/** Move lines under their document, in the order they arrive */
function groupByDocument(rows: InternalTransferRow[]): DocumentGroup[] {
  const map = new Map<string, DocumentGroup>();
  for (const r of rows) {
    let doc = map.get(r.documentUuid);
    if (!doc) {
      doc = {
        documentUuid: r.documentUuid,
        documentNumber: r.documentNumber,
        origin: r.origin,
        date: r.date,
        kind: r.kind,
        documentSource: r.documentSource,
        documentDestination: r.documentDestination,
        quantity: 0,
        lines: [],
      };
      map.set(r.documentUuid, doc);
    }
    doc.quantity += r.quantity;
    doc.lines.push(r);
  }
  return [...map.values()];
}

interface InternalTransferTableProps {
  rows: InternalTransferRow[];
  isLoading: boolean;
  error?: unknown;
  kindFilter: InternalKindFilter;
  onKindFilterChange: (kind: InternalKindFilter) => void;
}

interface DayProductGroup {
  key: string;
  date: Date;
  product: InternalTransferRow["product"];
  rows: InternalTransferRow[];
  stackQty: number;
  otherQty: number;
  documents: number;
}

interface DayGroup {
  key: string;
  label: string;
  products: DayProductGroup[];
  documents: Set<string>;
  /** Keyed by secondary unit, values already converted to it */
  totals: Record<string, { stack: number; other: number }>;
}

/** Local calendar day, matching how the Mutasi Persediaan tab shows dates */
const dayKey = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/**
 * Laporan Mutasi, tab Internal: same layout as the Mutasi Persediaan table —
 * one row per day and product, expandable into its transfer documents.
 */
export default function InternalTransferTable({
  rows,
  isLoading,
  error,
  kindFilter,
  onKindFilterChange,
}: InternalTransferTableProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const visible = kindFilter === "ALL" ? rows : rows.filter((r) => r.kind === kindFilter);
  const counts = {
    ALL: rows.length,
    STACK: rows.filter((r) => r.kind === "STACK").length,
    OTHER: rows.filter((r) => r.kind === "OTHER").length,
  };

  const groups = useMemo(() => {
    const map = new Map<string, DayProductGroup>();
    for (const r of visible) {
      const key = `${dayKey(r.date)}|${r.product.uuid ?? r.product.name}`;
      let g = map.get(key);
      if (!g) {
        g = { key, date: new Date(r.date), product: r.product, rows: [], stackQty: 0, otherQty: 0, documents: 0 };
        map.set(key, g);
      }
      g.rows.push(r);
      if (r.kind === "STACK") g.stackQty += r.quantity;
      else g.otherQty += r.quantity;
    }
    for (const g of map.values()) g.documents = new Set(g.rows.map((r) => r.documentUuid)).size;
    return [...map.values()].sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [visible]);

  // One collapsible header per day, summing the moved qty per secondary unit (Kg / Lembar / Liter)
  const days = useMemo(() => {
    const map = new Map<string, DayGroup>();
    for (const g of groups) {
      const key = dayKey(g.date.toISOString());
      let day = map.get(key);
      if (!day) {
        day = {
          key,
          label: g.date.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
          products: [],
          documents: new Set(),
          totals: {},
        };
        map.set(key, day);
      }
      day.products.push(g);
      g.rows.forEach((r) => day!.documents.add(r.documentUuid));
      const t = (day.totals[getSecondaryUnit(g.product.uom)] ??= { stack: 0, other: 0 });
      t.stack += getSecondaryQty(g.stackQty, g.product.uom);
      t.other += getSecondaryQty(g.otherQty, g.product.uom);
    }
    return [...map.values()];
  }, [groups]);

  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});
  const toggleDay = (key: string) => setExpandedDays((prev) => ({ ...prev, [key]: !prev[key] }));
  const allDaysExpanded = days.length > 0 && days.every((d) => expandedDays[d.key]);
  const toggleAllDays = () => {
    const next = !allDaysExpanded;
    setExpandedDays(Object.fromEntries(days.map((d) => [d.key, next])));
  };

  const dayTotals = (totals: DayGroup["totals"], pick: (t: { stack: number; other: number }) => number) => (
    <div className="flex flex-col items-end gap-1">
      {Object.entries(totals).map(([unit, t]) => (
        <div key={unit}>
          {formatQuantity(pick(t))} {unit}
        </div>
      ))}
    </div>
  );

  const toggle = (key: string) => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  const qtyCell = (qty: number, uom: string, className: string) =>
    qty > 0 ? (
      <div className="flex flex-col items-end">
        <span className={`font-extrabold ${className}`}>{qty.toLocaleString("id-ID")}</span>
        <span className="text-xs text-slate-400 dark:text-slate-500 font-normal mt-0.5">
          {formatSecondaryQty(qty, uom)}
        </span>
      </div>
    ) : (
      <div className="flex flex-col items-end text-slate-400">
        <span>0</span>
        <span className="text-xs font-normal mt-0.5">0 Kg</span>
      </div>
    );

  return (
    <div className="space-y-3">
      {/* Jenis filter */}
      <div className="flex flex-wrap gap-1.5">
        {(["ALL", "STACK", "OTHER"] as InternalKindFilter[]).map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => onKindFilterChange(kind)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
              kindFilter === kind
                ? "bg-blue-600 border-blue-600 text-white"
                : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            }`}
          >
            {kind === "ALL" ? "Semua" : KIND_LABEL[kind]} ({counts[kind]})
          </button>
        ))}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
        {!isLoading && !error && days.length > 0 && (
          <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <span className="text-xs font-semibold text-slate-500">
              {days.length} hari · {groups.length} baris produk
            </span>
            <button
              type="button"
              onClick={toggleAllDays}
              className="flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-500 cursor-pointer"
            >
              <ChevronsUpDown className="h-3.5 w-3.5" />
              {allDaysExpanded ? "Tutup semua tanggal" : "Buka semua tanggal"}
            </button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse table-layout-fixed">
            <thead className="bg-slate-50 dark:bg-slate-850/80 border-b border-slate-200 dark:border-slate-800">
              <tr className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                <th className="px-6 py-4 w-[15%]">Tanggal</th>
                <th className="px-6 py-4 w-[33%]">Produk</th>
                <th className="px-6 py-4 text-center w-[10%]">Dokumen</th>
                <th className="px-6 py-4 text-right w-[14%]">Antar Tumpukan</th>
                <th className="px-6 py-4 text-right w-[14%]">Internal Lain</th>
                <th className="px-6 py-4 text-right w-[14%]">Total Dipindah</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    {[16, 48, 8, 12, 12, 12].map((w, j) => (
                      <td key={j} className="px-6 py-4">
                        <div className={`h-4 bg-slate-200 dark:bg-slate-800 rounded ${j >= 3 ? "ml-auto" : ""}`} style={{ width: `${w * 4}px` }} />
                      </td>
                    ))}
                  </tr>
                ))
              ) : error ? (
                <tr>
                  <td colSpan={6} className="px-6 py-16 text-center text-red-600 dark:text-red-400 font-medium">
                    <span className="inline-flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4" />
                      Gagal memuat mutasi internal. Coba muat ulang halaman.
                    </span>
                  </td>
                </tr>
              ) : days.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-16 text-center text-slate-400 font-medium">
                    Tidak ada mutasi internal untuk periode dan kriteria ini.
                  </td>
                </tr>
              ) : (
                days.map((day) => {
                  const isDayExpanded = !!expandedDays[day.key];
                  return (
                    <React.Fragment key={day.key}>
                      <tr
                        onClick={() => toggleDay(day.key)}
                        className="bg-slate-100/70 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 cursor-pointer transition"
                      >
                        <td colSpan={2} className="px-6 py-5">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <ChevronRight
                              className={`h-4 w-4 transition-transform duration-200 shrink-0 text-slate-500 ${
                                isDayExpanded ? "rotate-90 text-blue-500" : ""
                              }`}
                            />
                            <CalendarDays className="h-4 w-4 text-blue-500 shrink-0" />
                            <span className="font-extrabold text-slate-800 dark:text-slate-100">{day.label}</span>
                            <span className="text-xs font-semibold text-slate-500">· {day.products.length} produk</span>
                          </div>
                        </td>
                        <td className="px-6 py-5 text-center font-bold text-slate-700 dark:text-slate-300">
                          {day.documents.size}
                        </td>
                        <td className="px-6 py-5 text-right text-sm font-extrabold text-violet-700 dark:text-violet-400">
                          {dayTotals(day.totals, (t) => t.stack)}
                        </td>
                        <td className="px-6 py-5 text-right text-sm font-extrabold text-slate-600 dark:text-slate-300">
                          {dayTotals(day.totals, (t) => t.other)}
                        </td>
                        <td className="px-6 py-5 text-right text-sm font-extrabold text-slate-800 dark:text-slate-100">
                          {dayTotals(day.totals, (t) => t.stack + t.other)}
                        </td>
                      </tr>
                      {isDayExpanded && day.products.map((g) => {
                  const isExpanded = !!expanded[g.key];
                  const uom = g.product.uom;
                  return (
                    <React.Fragment key={g.key}>
                      <tr
                        onClick={() => toggle(g.key)}
                        className={`hover:bg-slate-50/50 dark:hover:bg-slate-800/20 border-b border-slate-100 dark:border-slate-800/80 transition text-slate-700 dark:text-slate-300 cursor-pointer ${
                          isExpanded ? "bg-slate-50/20 dark:bg-slate-800/10" : ""
                        }`}
                      >
                        <td className="pl-14 pr-6 py-4 text-slate-500 font-medium text-xs">
                          <div className="flex items-center space-x-2">
                            <ChevronRight
                              className={`h-4 w-4 transition-transform duration-200 shrink-0 text-slate-400 ${
                                isExpanded ? "rotate-90 text-blue-500" : ""
                              }`}
                            />
                            <span>Detail dokumen</span>
                          </div>
                        </td>
                        <td className="px-6 py-4 font-bold text-slate-900 dark:text-slate-200">
                          <div>{g.product.name}</div>
                          <div className="text-[10px] text-slate-400 font-mono mt-0.5">{g.product.sku}</div>
                        </td>
                        <td className="px-6 py-4 text-center font-semibold text-slate-600 dark:text-slate-400">
                          {g.documents}
                        </td>
                        <td className="px-6 py-4 text-right">{qtyCell(g.stackQty, uom, "text-violet-600 dark:text-violet-400")}</td>
                        <td className="px-6 py-4 text-right">{qtyCell(g.otherQty, uom, "text-slate-600 dark:text-slate-300")}</td>
                        <td className="px-6 py-4 text-right font-bold text-slate-800 dark:text-slate-100">
                          <div>
                            {(g.stackQty + g.otherQty).toLocaleString("id-ID")}{" "}
                            <span className="text-[10px] text-slate-400 font-normal">{uom}</span>
                          </div>
                          <div className="text-xs text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                            {formatSecondaryQty(g.stackQty + g.otherQty, uom)}
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td
                            colSpan={6}
                            className="bg-slate-50/30 dark:bg-slate-900/30 px-8 py-4 border-b border-slate-100 dark:border-slate-800/80"
                          >
                            <div className="bg-white dark:bg-slate-850 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
                              <div className="bg-slate-100/70 dark:bg-slate-800/50 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
                                <span className="font-bold text-slate-800 dark:text-slate-200 text-xs uppercase tracking-wider flex items-center gap-1.5">
                                  <Layers className="h-4.5 w-4.5 text-violet-500 shrink-0" />
                                  Perpindahan di dalam gudang
                                </span>
                                <div className="flex flex-wrap gap-2 text-xs font-semibold">
                                  <span className="bg-violet-50 dark:bg-violet-950/20 text-violet-700 dark:text-violet-400 px-2 py-0.5 rounded border border-violet-100/30 dark:border-violet-900/20">
                                    Antar Tumpukan: {g.stackQty.toLocaleString("id-ID")} {uom}
                                  </span>
                                  <span className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded border border-slate-200/50 dark:border-slate-700/50">
                                    Internal Lain: {g.otherQty.toLocaleString("id-ID")} {uom}
                                  </span>
                                </div>
                              </div>

                              <div className="p-4 space-y-2">
                                <h4 className="text-xs font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                                  <FileText className="h-4 w-4 text-blue-500 shrink-0" />
                                  Daftar Dokumen Mutasi Internal &amp; Move Line
                                </h4>
                                <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-xl">
                                  <table className="w-full text-left border-collapse text-xs">
                                    <thead>
                                      <tr className="bg-slate-50/50 border-b border-slate-100 dark:border-slate-800 text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                                        <th className="px-3 py-2 w-[11%]">Waktu</th>
                                        <th className="px-3 py-2 w-[21%]">No. Dokumen / Move Line</th>
                                        <th className="px-3 py-2 text-center w-[12%]">Jenis</th>
                                        <th className="px-3 py-2 w-[18%]">Lot</th>
                                        <th className="px-3 py-2 w-[28%]">Dari → Ke</th>
                                        <th className="px-3 py-2 text-right w-[10%]">Qty</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                      {groupByDocument(g.rows).map((doc) => (
                                        <React.Fragment key={doc.documentUuid}>
                                          {/* Document header: locations as written on the document */}
                                          <tr className="bg-slate-50/40 dark:bg-slate-800/20">
                                            <td className="px-3 py-2 text-slate-500 font-mono text-[10px]">
                                              {new Date(doc.date).toLocaleString("id-ID", {
                                                day: "numeric",
                                                month: "short",
                                                hour: "2-digit",
                                                minute: "2-digit",
                                              })}
                                            </td>
                                            <td className="px-3 py-2">
                                              <div className="font-mono font-bold text-slate-800 dark:text-slate-300 text-[11px] whitespace-nowrap">
                                                <span className="mr-1">📄</span>
                                                {doc.documentNumber}
                                              </div>
                                              {doc.origin && doc.origin.trim() !== "-" && (
                                                <div className="text-[10px] text-slate-400 mt-0.5">Asal: {doc.origin.replace(/\s*-\s*$/, "")}</div>
                                              )}
                                            </td>
                                            <td className="px-3 py-2 text-center">
                                              <span
                                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider border ${
                                                  doc.kind === "STACK"
                                                    ? "bg-violet-50 dark:bg-violet-950/20 text-violet-700 dark:text-violet-400 border-violet-100/40 dark:border-violet-900/30"
                                                    : "bg-amber-50 dark:bg-amber-950/20 text-amber-700 dark:text-amber-400 border-amber-100/40 dark:border-amber-900/30"
                                                }`}
                                              >
                                                {KIND_LABEL[doc.kind]}
                                              </span>
                                            </td>
                                            <td className="px-3 py-2 text-slate-400 text-[10px]">
                                              {doc.lines.length} move line
                                            </td>
                                            <td className="px-3 py-2 text-[11px] text-slate-700 dark:text-slate-300">
                                              <span className="inline-flex flex-wrap items-center gap-1">
                                                <span className="font-semibold">{doc.documentSource || "-"}</span>
                                                <ArrowRight className="h-3 w-3 text-violet-500 shrink-0" />
                                                <span className="font-semibold">{doc.documentDestination || "-"}</span>
                                              </span>
                                            </td>
                                            <td className="px-3 py-2 text-right font-bold text-[11px] text-violet-600 dark:text-violet-400">
                                              <div>{doc.quantity.toLocaleString("id-ID")}</div>
                                              <div className="text-[10px] text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                                                {formatSecondaryQty(doc.quantity, uom)}
                                              </div>
                                            </td>
                                          </tr>
                                          {/* Move lines: the WMS operation, real stack and lot */}
                                          {doc.lines.map((r, idx) => (
                                            <tr key={`${doc.documentUuid}-${idx}`} className="hover:bg-slate-50/30 dark:hover:bg-slate-800/10 transition">
                                              <td className="px-3 py-1.5" />
                                              <td className="px-3 py-1.5 pl-6 font-mono text-[10px] text-slate-500 whitespace-nowrap">
                                                ↳ {r.pickingName || "Move line"}
                                              </td>
                                              <td className="px-3 py-1.5" />
                                              <td className="px-3 py-1.5 text-slate-600 dark:text-slate-400 font-mono text-[10px] break-words">
                                                {r.lotName || "-"}
                                              </td>
                                              <td className="px-3 py-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                                                <span className="inline-flex flex-wrap items-center gap-1">
                                                  <span>{r.sourceLocation || "-"}</span>
                                                  <ArrowRight className="h-3 w-3 text-slate-400 shrink-0" />
                                                  <span>{r.destinationLocation || "-"}</span>
                                                </span>
                                              </td>
                                              <td className="px-3 py-1.5 text-right text-[11px] text-slate-600 dark:text-slate-400">
                                                <div>{r.quantity.toLocaleString("id-ID")}</div>
                                                <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">
                                                  {formatSecondaryQty(r.quantity, uom)}
                                                </div>
                                              </td>
                                            </tr>
                                          ))}
                                        </React.Fragment>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
