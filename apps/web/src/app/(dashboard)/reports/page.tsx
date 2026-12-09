"use client";

import React, { useMemo, useState } from "react";
import { useInternalTransfers, useReports } from "@/hooks/useReports";
import InternalTransferTable, { type InternalKindFilter } from "@/components/reports/InternalTransferTable";
import { useAuthStore } from "@/store/auth";
import { ProductSearchSelect } from "@/components/ProductSearchSelect";
import {
  formatQuantity,
  formatSecondaryQty,
  getSecondaryQty,
  getSecondaryUnit,
} from "@/lib/quantity";
import { toast } from "sonner";
import {
  BarChart3,
  Download,
  FileText,
  Filter,
  ChevronRight,
  ChevronsUpDown,
  CalendarDays,
  TrendingDown,
  TrendingUp,
  MapPin,
  ExternalLink,
  AlertTriangle,
  Layers,
} from "lucide-react";
import Link from "next/link";

type TotalField = "incoming" | "outgoing";
// Keyed by secondary unit (Kg / Lembar / Liter / ...), values already converted to that unit
type UnitTotals = Record<string, Record<TotalField, number>>;

interface DateGroup {
  key: string;
  label: string;
  rows: any[];
  totals: UnitTotals;
  incomingProductCount: number;
  outgoingProductCount: number;
}

const toDateKey = (value: string | Date) => {
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// Keeps the API order of the days; sums masuk/keluar per secondary unit (Kg, Lembar, Liter...).
function groupReportByDate(rows: any[]): DateGroup[] {
  const groups = new Map<string, DateGroup>();
  for (const row of rows) {
    const key = toDateKey(row.date);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        label: new Date(row.date).toLocaleDateString("id-ID", {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        }),
        rows: [],
        totals: {},
        incomingProductCount: 0,
        outgoingProductCount: 0,
      };
      groups.set(key, group);
    }
    group.rows.push(row);
    if (row.incoming > 0) group.incomingProductCount += 1;
    if (row.outgoing > 0) group.outgoingProductCount += 1;
    const uom = row.product?.uom;
    const t = (group.totals[getSecondaryUnit(uom)] ??= { incoming: 0, outgoing: 0 });
    t.incoming += getSecondaryQty(row.incoming || 0, uom);
    t.outgoing += getSecondaryQty(row.outgoing || 0, uom);
  }
  return Array.from(groups.values());
}

/** One line per secondary unit (Kg / Lembar / Liter), e.g. "-1.250 Kg" */
function UnitLines({
  totals,
  pick,
  sign = "",
}: {
  totals: UnitTotals;
  pick: (t: Record<TotalField, number>) => number;
  sign?: string;
}) {
  return (
    <div className="flex flex-col items-end gap-0.5">
      {Object.entries(totals).map(([unit, t]) => {
        const value = pick(t);
        const prefix = value > 0 ? sign : "";
        return (
          <div key={unit} className={value === 0 ? "text-slate-400 font-semibold" : undefined}>
            {prefix}
            {formatQuantity(value)} <span className="text-[11px] font-semibold opacity-70">{unit}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Muted placeholder for a product row that had no movement */
const EmptyQty = () => <span className="text-slate-300 dark:text-slate-600 font-semibold">—</span>;

export default function ReportsPage() {
  const { activeWarehouse } = useAuthStore();

  // Default date range: last 7 days
  const [startDate, setStartDate] = useState(() => {
    const d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const YYYY = d.getFullYear();
    const MM = String(d.getMonth() + 1).padStart(2, "0");
    const DD = String(d.getDate()).padStart(2, "0");
    return `${YYYY}-${MM}-${DD}`;
  });
  const [endDate, setEndDate] = useState(() => {
    const d = new Date();
    const YYYY = d.getFullYear();
    const MM = String(d.getMonth() + 1).padStart(2, "0");
    const DD = String(d.getDate()).padStart(2, "0");
    return `${YYYY}-${MM}-${DD}`;
  });

  const [productId, setProductId] = useState("");
  const [category, setCategory] = useState("");
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({});

  const toggleRow = (key: string) => {
    setExpandedRows((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const toggleDate = (key: string) => {
    setExpandedDates((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Product filter is handled server-side by ProductSearchSelect

  const { reportData, isLoading, exportPdf, exportCsv } = useReports({
    startDate,
    endDate,
    productId,
    category,
  });

  // Group rows per day, with a per-UoM summary (stok awal, masuk, keluar, stok akhir)
  const dateGroups = useMemo(() => groupReportByDate(reportData), [reportData]);
  const allDatesExpanded =
    dateGroups.length > 0 && dateGroups.every((g) => expandedDates[g.key]);
  const toggleAllDates = () => {
    const next = !allDatesExpanded;
    setExpandedDates(
      Object.fromEntries(dateGroups.map((g) => [g.key, next])),
    );
  };

  // Tab Internal: stock moved inside the warehouse (Odoo internal transfers)
  const [tab, setTab] = useState<"mutasi" | "internal">("mutasi");
  const [internalKind, setInternalKind] = useState<InternalKindFilter>("ALL");
  const internal = useInternalTransfers({ startDate, endDate, productId }, tab === "internal");
  const isInternalTab = tab === "internal";
  const exportDisabled = isInternalTab
    ? internal.isLoading || internal.transfers.length === 0
    : isLoading || reportData.length === 0;

  const handleExportPdf = async () => {
    const toastId = toast.loading("Membuat laporan PDF...");
    try {
      await exportPdf();
      toast.success("Laporan PDF berhasil diunduh.", { id: toastId });
    } catch (e) {
      toast.error("Gagal mengekspor laporan PDF.", { id: toastId });
    }
  };

  const handleExportCsv = async () => {
    const toastId = toast.loading("Mengekspor berkas Excel...");
    try {
      await (isInternalTab ? internal.exportCsv() : exportCsv());
      toast.success("Berkas Excel (.csv) berhasil diunduh.", { id: toastId });
    } catch (e) {
      toast.error("Gagal mengekspor berkas Excel.", { id: toastId });
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between space-y-4 sm:space-y-0">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight flex items-center gap-2">
            <BarChart3 className="h-8 w-8 text-blue-600 shrink-0" />
            Laporan Mutasi Persediaan
          </h1>
          <p className="text-slate-500 mt-1 text-sm">
            Pantau pergerakan stok awal, stok masuk, keluar, dan stok akhir
            harian produk untuk gudang:{" "}
            <span className="font-semibold text-blue-600">
              {activeWarehouse?.name || "Belum Dipilih"}
            </span>
          </p>
        </div>

        {/* Export buttons */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={handleExportCsv}
            disabled={exportDisabled}
            className="flex items-center justify-center bg-white border border-slate-200 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold px-4 py-2.5 rounded-xl shadow-xs transition cursor-pointer text-sm disabled:opacity-50"
          >
            <Download className="h-4.5 w-4.5 mr-2 text-slate-500" />
            Ekspor Excel
          </button>

          {!isInternalTab && (
            <button
              onClick={handleExportPdf}
              disabled={exportDisabled}
              className="flex items-center justify-center bg-blue-600 hover:bg-blue-500 text-white font-bold px-4 py-2.5 rounded-xl shadow-lg hover:shadow-blue-500/10 transition cursor-pointer text-sm disabled:opacity-50"
            >
              <FileText className="h-4.5 w-4.5 mr-2" />
              Unduh PDF
            </button>
          )}
        </div>
      </div>

      {/* Filters Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex items-center gap-2 font-bold text-sm text-slate-700 dark:text-slate-300">
          <Filter className="h-4.5 w-4.5 text-slate-500" />
          <span>Atur Kriteria Laporan</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Start Date */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Dari Tanggal
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:bg-white"
            />
          </div>

          {/* End Date */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Hingga Tanggal
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:bg-white"
            />
          </div>

          {/* Product selection */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Filter Produk
            </label>
            <ProductSearchSelect
              value={productId}
              onValueChange={(val) => setProductId(val)}
              placeholder="Semua Produk"
              clearable
            />
          </div>

          {/* Category selection */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Kategori
            </label>
            <input
              type="text"
              placeholder="Ketik Kategori (misal: Beras)"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-blue-500 focus:bg-white"
            />
          </div>
        </div>
      </div>

      {/* Tabs: daily stock movement / internal transfers */}
      <div className="flex gap-1 p-1 bg-slate-100 dark:bg-slate-800/60 rounded-xl w-fit" role="tablist">
        {([
          { key: "mutasi", label: "Mutasi Persediaan", icon: BarChart3 },
          { key: "internal", label: "Internal (Antar Tumpukan)", icon: Layers },
        ] as const).map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-bold transition cursor-pointer ${
              tab === key
                ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm"
                : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {isInternalTab ? (
        <InternalTransferTable
          rows={internal.transfers}
          isLoading={internal.isLoading}
          error={internal.error}
          kindFilter={internalKind}
          onKindFilterChange={setInternalKind}
        />
      ) : (
      /* Report Table */
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
        {!isLoading && dateGroups.length > 0 && (
          <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <span className="text-xs font-semibold text-slate-500">
              {dateGroups.length} hari · {reportData.length} baris produk
            </span>
            <button
              type="button"
              onClick={toggleAllDates}
              className="flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-500 cursor-pointer"
            >
              <ChevronsUpDown className="h-3.5 w-3.5" />
              {allDatesExpanded ? "Tutup semua tanggal" : "Buka semua tanggal"}
            </button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse table-layout-fixed">
            <thead className="bg-slate-50 dark:bg-slate-850/80 border-b border-slate-200 dark:border-slate-800">
              <tr className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                <th className="px-6 py-4 w-[15%]">Tanggal</th>
                <th className="px-6 py-4 w-[29%]">Produk</th>
                <th className="px-6 py-4 text-right w-[14%]">Stock Awal</th>
                <th className="px-6 py-4 text-right w-[14%]">Masuk</th>
                <th className="px-6 py-4 text-right w-[14%]">Keluar</th>
                <th className="px-6 py-4 text-right w-[14%]">Stock Akhir</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="px-6 py-4">
                      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-16"></div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-48"></div>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-12 ml-auto"></div>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-12 ml-auto"></div>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-12 ml-auto"></div>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-12 ml-auto"></div>
                    </td>
                  </tr>
                ))
              ) : reportData.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-6 py-16 text-center text-slate-400 font-medium"
                  >
                    Tidak ada data mutasi persediaan untuk periode dan kriteria
                    ini.
                  </td>
                </tr>
              ) : (
                dateGroups.map((group) => {
                  const isDateExpanded = !!expandedDates[group.key];
                  return (
                    <React.Fragment key={group.key}>
                      <tr
                        onClick={() => toggleDate(group.key)}
                        className={`border-b border-slate-200 dark:border-slate-800 cursor-pointer transition ${
                          isDateExpanded
                            ? "bg-blue-50/60 dark:bg-blue-950/20"
                            : "bg-slate-50/80 dark:bg-slate-800/40 hover:bg-slate-100/80 dark:hover:bg-slate-800/70"
                        }`}
                      >
                        <td
                          colSpan={2}
                          className={`px-6 py-5 border-l-4 ${
                            isDateExpanded ? "border-blue-500" : "border-transparent"
                          }`}
                        >
                          <div className="flex items-center gap-4">
                            <ChevronRight
                              className={`h-4 w-4 transition-transform duration-200 shrink-0 text-slate-400 ${
                                isDateExpanded ? "rotate-90 text-blue-500" : ""
                              }`}
                            />
                            {/* Calendar-style day badge */}
                            <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-700 dark:bg-slate-900">
                              <span className="text-[9px] font-bold uppercase leading-none text-blue-600 dark:text-blue-400">
                                {new Date(group.rows[0].date).toLocaleDateString("id-ID", { month: "short" })}
                              </span>
                              <span className="text-lg font-extrabold leading-tight text-slate-800 dark:text-slate-100">
                                {new Date(group.rows[0].date).getDate()}
                              </span>
                            </div>
                            <div className="min-w-0 space-y-1.5">
                              <div className="font-extrabold text-slate-800 dark:text-slate-100">
                                {group.label}
                              </div>
                              <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                                <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-slate-600 dark:bg-slate-700/60 dark:text-slate-300">
                                  {group.rows.length} produk
                                </span>
                                {group.incomingProductCount > 0 && (
                                  <span className="rounded-full bg-emerald-100/80 px-2 py-0.5 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                                    {group.incomingProductCount} produk masuk
                                  </span>
                                )}
                                {group.outgoingProductCount > 0 && (
                                  <span className="rounded-full bg-red-100/80 px-2 py-0.5 text-red-700 dark:bg-red-950/40 dark:text-red-400">
                                    {group.outgoingProductCount} produk keluar
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-5" />
                        <td className="px-6 py-5 text-right text-sm font-extrabold text-emerald-700 dark:text-emerald-400">
                          <UnitLines totals={group.totals} pick={(t) => t.incoming} sign="+" />
                        </td>
                        <td className="px-6 py-5 text-right text-sm font-extrabold text-red-700 dark:text-red-400">
                          <UnitLines totals={group.totals} pick={(t) => t.outgoing} sign="-" />
                        </td>
                        <td className="px-6 py-5" />
                      </tr>
                      {isDateExpanded && group.rows.map((row: any, idx: number) => {
                  const rowKey = `${group.key}-${idx}`;
                  const hasIncoming = row.incoming > 0;
                  const hasOutgoing = row.outgoing > 0;
                  const isExpanded = !!expandedRows[rowKey];

                  return (
                    <React.Fragment key={rowKey}>
                      <tr
                        onClick={() => toggleRow(rowKey)}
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
                            <span>{row.locations?.length ?? 0} lokasi</span>
                          </div>
                        </td>
                        <td className="px-6 py-4 font-bold text-slate-900 dark:text-slate-200">
                          <div>{row.product.name}</div>
                          <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                            {row.product.sku}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-right font-semibold text-slate-600 dark:text-slate-400">
                          <div>
                            {row.openingStock.toLocaleString("id-ID")}{" "}
                            <span className="text-[10px] text-slate-400 font-normal">
                              {row.product.uom}
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                            {formatSecondaryQty(row.openingStock, row.product.uom)}
                          </div>
                        </td>
                        <td
                          className={`px-6 py-4 text-right font-extrabold ${
                            hasIncoming
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-slate-400"
                          }`}
                        >
                          <div className="flex flex-col items-end">
                            {hasIncoming ? (
                              <>
                                <span className="flex items-center justify-end gap-1">
                                  +{row.incoming.toLocaleString("id-ID")}
                                  <TrendingUp className="h-3.5 w-3.5" />
                                </span>
                                <span className="text-xs text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                                  +{formatSecondaryQty(row.incoming, row.product.uom)}
                                </span>
                              </>
                            ) : (
                              <EmptyQty />
                            )}
                          </div>
                        </td>
                        <td
                          className={`px-6 py-4 text-right font-extrabold ${
                            hasOutgoing
                              ? "text-red-600 dark:text-red-400"
                              : "text-slate-400"
                          }`}
                        >
                          <div className="flex flex-col items-end">
                            {hasOutgoing ? (
                              <>
                                <span className="flex items-center justify-end gap-1">
                                  -{row.outgoing.toLocaleString("id-ID")}
                                  <TrendingDown className="h-3.5 w-3.5" />
                                </span>
                                <span className="text-xs text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                                  -{formatSecondaryQty(row.outgoing, row.product.uom)}
                                </span>
                              </>
                            ) : (
                              <EmptyQty />
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-right font-bold text-slate-800 dark:text-slate-100">
                          <div>
                            {row.closingStock.toLocaleString("id-ID")}{" "}
                            <span className="text-[10px] text-slate-400 font-normal">
                              {row.product.uom}
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                            {formatSecondaryQty(row.closingStock, row.product.uom)}
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td
                            colSpan={6}
                            className="bg-slate-50/30 dark:bg-slate-900/30 px-8 py-4 border-b border-slate-100 dark:border-slate-800/80"
                          >
                            <div className="space-y-6">
                              {row.locations.map((loc: any, locIdx: number) => {
                                const hasLocIn = loc.inOperations && loc.inOperations.length > 0;
                                const hasLocOut = loc.outOperations && loc.outOperations.length > 0;

                                return (
                                  <div
                                    key={locIdx}
                                    className="bg-white dark:bg-slate-850 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs"
                                  >
                                    {/* Location Header and Summary */}
                                    <div className="bg-slate-100/70 dark:bg-slate-800/50 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 dark:border-slate-800">
                                      <span className="font-bold text-slate-800 dark:text-slate-200 text-xs uppercase tracking-wider flex items-center gap-1.5">
                                        <MapPin className="h-4.5 w-4.5 text-blue-500 shrink-0" />
                                        {loc.locationName}
                                      </span>
                                      
                                      <div className="flex flex-wrap gap-2 text-xs font-semibold">
                                        <span className="bg-slate-100 dark:bg-slate-800 text-slate-650 dark:text-slate-350 px-2 py-0.5 rounded border border-slate-200/50 dark:border-slate-700/50">
                                          Stok Awal: {loc.openingStock.toLocaleString("id-ID")} {row.product.uom}
                                        </span>
                                        <span className="bg-emerald-50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-400 px-2 py-0.5 rounded border border-emerald-100/30 dark:border-emerald-900/20">
                                          Total Masuk: +{loc.totalIn.toLocaleString("id-ID")} {row.product.uom}
                                        </span>
                                        <span className="bg-red-50 dark:bg-red-950/20 text-red-700 dark:text-red-400 px-2 py-0.5 rounded border border-red-100/30 dark:border-red-900/20">
                                          Total Keluar: -{loc.totalOut.toLocaleString("id-ID")} {row.product.uom}
                                        </span>
                                        <span className="bg-blue-50 dark:bg-blue-950/20 text-blue-700 dark:text-blue-400 px-2 py-0.5 rounded border border-blue-100/30 dark:border-blue-900/20">
                                          Stok Akhir: {loc.closingStock.toLocaleString("id-ID")} {row.product.uom}
                                        </span>
                                      </div>
                                    </div>

                                    {loc.closingStock < 0 && (
                                      <div className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-300">
                                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                                        <span>
                                          Stok akhir minus: ada barang keluar di gate yang belum tercatat di ERP untuk lokasi ini (stok ERP sudah habis). Cek tiket yang ditandai &quot;Belum ada dokumen ERP&quot;.
                                        </span>
                                      </div>
                                    )}

                                    <div className="p-4 space-y-2">
                                      <h4 className="text-xs font-bold text-slate-550 dark:text-slate-400 flex items-center gap-1.5">
                                        <FileText className="h-4 w-4 text-blue-500 shrink-0" />
                                        Daftar Transaksi Pergerakan Persediaan (Masuk / Keluar)
                                      </h4>
                                      {(() => {
                                        const allOps = [
                                          ...(loc.inOperations || []),
                                          ...(loc.outOperations || []),
                                        ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

                                        if (allOps.length === 0) {
                                          return (
                                            <p className="text-xs text-slate-400 italic py-4 text-center">
                                              Tidak ada transaksi di lokasi ini.
                                            </p>
                                          );
                                        }

                                        return (
                                          <div className="overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-xl">
                                            <table className="w-full text-left border-collapse text-xs">
                                              <thead>
                                                <tr className="bg-slate-50/50 border-b border-slate-100 dark:border-slate-800 text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                                                  <th className="px-3 py-2 w-[15%]">Waktu</th>
                                                  <th className="px-3 py-2 w-[15%]">No. Tiket</th>
                                                  <th className="px-3 py-2 text-center w-[12%]">Tipe</th>
                                                  <th className="px-3 py-2 w-[22%]">Client / Partner</th>
                                                  <th className="px-3 py-2 w-[10%]">Status</th>
                                                  <th className="px-3 py-2 w-[20%]">Ref Dokumen</th>
                                                  <th className="px-3 py-2 text-right w-[8%]">Qty</th>
                                                  <th className="px-3 py-2 text-center w-[8%]">Detail</th>
                                                </tr>
                                              </thead>
                                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                                {allOps.map((tx: any, txIdx: number) => {
                                                  const isIncoming = tx.cardType === "IN";
                                                  return (
                                                    <tr key={txIdx} className="hover:bg-slate-50/30 dark:hover:bg-slate-800/10 transition">
                                                      <td className="px-3 py-2 text-slate-500 font-mono text-[10px]">
                                                        {new Date(tx.createdAt).toLocaleString("id-ID", {
                                                          day: "numeric",
                                                          month: "short",
                                                          hour: "2-digit",
                                                          minute: "2-digit",
                                                        })}
                                                      </td>
                                                      <td className="px-3 py-2 font-mono font-bold text-slate-800 dark:text-slate-300 text-[11px] whitespace-nowrap">
                                                        <span className="mr-1">{tx.type === "GATE_OPERATION" ? "🚚" : "📄"}</span>
                                                        {tx.opNumber}
                                                      </td>
                                                      <td className="px-3 py-2 text-center">
                                                        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ${
                                                          isIncoming
                                                            ? "bg-emerald-50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-400 border border-emerald-100/40 dark:border-emerald-900/30"
                                                            : "bg-red-50 dark:bg-red-950/20 text-red-700 dark:text-red-400 border border-red-100/40 dark:border-red-900/30"
                                                        }`}>
                                                          {isIncoming ? (
                                                            <>
                                                              <TrendingUp className="h-3 w-3" />
                                                              Masuk
                                                            </>
                                                          ) : (
                                                            <>
                                                              <TrendingDown className="h-3 w-3" />
                                                              Keluar
                                                            </>
                                                          )}
                                                        </span>
                                                      </td>
                                                      <td className="px-3 py-2 text-slate-650 dark:text-slate-350 text-[11px]">
                                                         {tx.type === "ADJUSTMENT_IN" || tx.type === "ADJUSTMENT_OUT" ? (
                                                           <div className="space-y-0.5">
                                                             <div className="font-semibold text-blue-600 dark:text-blue-455">
                                                               {tx.clientPartner || tx.driverName}
                                                             </div>
                                                             <div className="text-[9px] text-slate-400">
                                                               ERP: {tx.erpQty} | Gate: {tx.totalGateQty} (Selisih: {tx.adjustmentQty})
                                                             </div>
                                                           </div>
                                                         ) : tx.type === "ERP_DOCUMENT" ? (
                                                           <span>{tx.clientPartner || "-"}</span>
                                                         ) : (
                                                           <span>{tx.clientPartner || `${tx.driverName} (${tx.licensePlate})`}</span>
                                                         )}
                                                       </td>
                                                      <td className="px-3 py-2">
                                                        {tx.type === "ADJUSTMENT_IN" || tx.type === "ADJUSTMENT_OUT" ? (
                                                          <span className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ${
                                                            tx.type === "ADJUSTMENT_IN"
                                                              ? "bg-purple-50 dark:bg-purple-950/20 text-purple-700 dark:text-purple-400 border border-purple-100/40 dark:border-purple-900/30"
                                                              : "bg-indigo-50 dark:bg-indigo-950/20 text-indigo-700 dark:text-indigo-400 border border-indigo-100/40 dark:border-indigo-900/30"
                                                          }`}>
                                                            {tx.type}
                                                          </span>
                                                        ) : (
                                                          <span className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-bold ${
                                                            tx.status === "VERIFIED"
                                                              ? "bg-emerald-50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-455"
                                                              : "bg-amber-50 dark:bg-amber-950/20 text-amber-700 dark:text-amber-455"
                                                          }`}>
                                                            {tx.status}
                                                          </span>
                                                        )}
                                                      </td>
                                                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400 font-mono text-[10px]">
                                                        {tx.referenceDocument || "-"}
                                                        {tx.type === "GATE_OPERATION" && (!tx.referenceDocument || tx.referenceDocument === "-") && (
                                                          <div className="mt-0.5 inline-flex items-center gap-1 font-sans text-[9px] font-bold text-amber-700 dark:text-amber-400">
                                                            <AlertTriangle className="h-3 w-3 shrink-0" />
                                                            Belum ada dokumen ERP
                                                          </div>
                                                        )}
                                                      </td>
                                                      <td className={`px-3 py-2 text-right font-bold text-[11px] ${
                                                        isIncoming
                                                          ? "text-emerald-650 dark:text-emerald-455"
                                                          : "text-red-600 dark:text-red-455"
                                                      }`}>
                                                        <div>
                                                          {isIncoming ? "+" : "-"}
                                                          {tx.quantity.toLocaleString("id-ID")}
                                                        </div>
                                                        <div className="text-[10px] text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                                                          {isIncoming ? "+" : "-"}
                                                          {formatSecondaryQty(tx.quantity, row.product.uom)}
                                                        </div>
                                                      </td>
                                                      <td className="px-3 py-2 text-center">
                                                         {tx.type === "ADJUSTMENT_IN" || tx.type === "ADJUSTMENT_OUT" || tx.type === "ERP_DOCUMENT" ? (
                                                           <span className="text-slate-400">-</span>
                                                         ) : (
                                                           <Link
                                                             href={`/gate-operations/${tx.uuid}`}
                                                             className="inline-flex items-center justify-center p-1 text-blue-600 dark:text-blue-455 hover:bg-blue-50 dark:hover:bg-blue-950/20 rounded-lg transition"
                                                           >
                                                             <ExternalLink className="h-3.5 w-3.5" />
                                                           </Link>
                                                         )}
                                                       </td>
                                                    </tr>
                                                  );
                                                })}
                                              </tbody>
                                            </table>
                                          </div>
                                        );
                                      })()}
                                    </div>
                                  </div>
                                );
                              })}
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
      )}
    </div>
  );
}
