"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuthStore } from "@/store/auth";
import {
  usePublicStackCardInfo,
  usePublicStackCards,
  usePublicStackCardDates,
  usePublicStackCardLocations,
  usePublicStackCardOpname,
  usePublicStackCardExport,
  useStackCardQrLocations,
  type StackCardOpnameCalculation,
} from "@/hooks/useStackCard";
import { toast } from "sonner";
import {
  KARTU_TUMPUKAN_KANWIL,
  KARTU_TUMPUKAN_SIGN_CITY,
  type PublicStackCardInfo,
  type PublicStackCardLocation,
} from "@bulog-wms/schema";
import { useTheme } from "@/app/theme-provider";
import {
  Warehouse as WarehouseIcon,
  MapPin,
  Calendar,
  Layers,
  Tag,
  Box,
  Scale,
  Printer,
  FileSpreadsheet,
  Loader2,
  Info,
  LogIn,
  LayoutDashboard,
  Moon,
  Sun,
  Search,
  Calculator,
  StickyNote,
  QrCode,
} from "lucide-react";
import TablePagination from "@/components/TablePagination";
import StackCardMobileList from "@/components/stack-card/StackCardMobileList";

// Print formatters follow the official Kartu Tumpukan sheet: dd/mm/yyyy dates
// and "1,744" style numbers
const pad2 = (n: number) => String(n).padStart(2, "0");

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return isNaN(date.getTime()) ? null : date;
}

function formatPrintDate(value: string | null | undefined): string {
  const date = parseDate(value);
  if (!date) return value || "";
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

function formatPrintNumber(value: number | null | undefined): string {
  return (value ?? 0).toLocaleString("en-US", { maximumFractionDigits: 3 });
}

function formatOpnameQty(value: number): string {
  return value.toLocaleString("id-ID", { maximumFractionDigits: 3 });
}

const MOBILE_SORT_FIELDS = [
  ["placementDate", "Tanggal Penempatan"],
  ["expiredDate", "Expired Date"],
  ["productName", "Produk"],
  ["sku", "SKU"],
  ["lot", "Lot"],
  ["shelfLife", "Umur Simpan"],
  ["quantity", "Kuantitas"],
  ["quantum", "Kuantum"],
] as const;

// Main Page wrapper with Suspense to handle useSearchParams in Next.js static builds
export default function KartuTumpukanPublicPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-500">
          <div className="text-center">
            <svg
              className="animate-spin h-8 w-8 text-blue-600 mx-auto mb-4"
              viewBox="0 0 24 24"
              fill="none"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              ></circle>
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              ></path>
            </svg>
            <p className="font-semibold text-sm">Memuat aplikasi...</p>
          </div>
        </div>
      }
    >
      <KartuTumpukanContent />
    </Suspense>
  );
}

// The page is opened with ?id={location uuid}, the link inside the QR code.
// &pilih=1 lists the other tumpukan in the same warehouse.
function KartuTumpukanContent() {
  const searchParams = useSearchParams();
  const token = useAuthStore((state) => state.token);
  const locationUuid = searchParams.get("id") || "";

  const { info, error, isLoading } = usePublicStackCardInfo(
    locationUuid || undefined,
  );

  if (!locationUuid) {
    // Links with ?location=... were replaced by the QR code link
    if (searchParams.has("location")) {
      return (
        <NoticeScreen
          title="Tautan tidak berlaku lagi"
          message="Pindai QR Code pada tumpukan untuk membuka kartu tumpukan."
        />
      );
    }
    if (!token) {
      return (
        <NoticeScreen
          title="Pindai QR Code tumpukan"
          message="Kartu tumpukan dibuka dengan memindai QR Code yang terpasang pada tumpukan."
        />
      );
    }
    return <ActiveWarehouseSelection />;
  }

  if (isLoading) {
    return <NoticeScreen title="Memuat kartu tumpukan..." />;
  }
  if (!info) {
    return error?.response?.status === 404 ? (
      <NoticeScreen
        title="Tumpukan tidak ditemukan"
        message="QR Code ini tidak terhubung ke tumpukan yang aktif."
      />
    ) : (
      <NoticeScreen
        title="Gagal memuat kartu tumpukan"
        message="Periksa koneksi internet, lalu muat ulang halaman."
      />
    );
  }

  if (searchParams.has("pilih")) {
    return <SameWarehouseSelection info={info} />;
  }
  return <KartuTumpukanDetail key={info.uuid} info={info} />;
}

function KartuTumpukanDetail({ info }: { info: PublicStackCardInfo }) {
  const { user, activeWarehouse, hasPermission } = useAuthStore();
  const locationUuid = info.uuid;
  const canPrintQr =
    !!user &&
    activeWarehouse?.uuid === info.warehouse.uuid &&
    hasPermission("update", "Inventory");

  // Date selection state
  const [selectedDate, setSelectedDate] = useState<string>("");

  // Search/Filters inside the location
  const [search, setSearch] = useState<string>("");

  // Pagination & Sorting
  const [page, setPage] = useState<number>(1);
  const [limit, setLimit] = useState<number>(10);
  const [sortField, setSortField] = useState<string>("placementDate");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");

  // Fetch available dates for the selected location (unauthenticated)
  const { dates: publishedDates, isLoading: datesLoading } =
    usePublicStackCardDates(locationUuid);

  // Set default date when publishedDates load
  useEffect(() => {
    if (publishedDates && publishedDates.length > 0) {
      const firstDate = publishedDates[0];
      setSelectedDate(firstDate);
    } else {
      setSelectedDate("");
    }
  }, [publishedDates]);

  // Fetch stack cards data strictly for this location
  const { stackCardData, isLoading: dataLoading } = usePublicStackCards(
    locationUuid,
    {
      snapshotDate: selectedDate,
      search: search,
      page,
      limit,
    },
  );

  // Latest non-empty Stock Opname calculation for this tumpukan (screen only)
  const { opname, isLoading: opnameLoading } = usePublicStackCardOpname(locationUuid);

  // Every row of the location for the printed sheet, independent of the
  // on-screen search and pagination
  const { stackCardData: printData } = usePublicStackCards(locationUuid, {
    snapshotDate: selectedDate,
    page: 1,
    limit: 1000,
  });

  // Handle Print Action
  const handlePrint = () => {
    window.print();
  };

  // Excel of every published row of this tumpukan on the selected date
  const { exportPublicStackCardsXlsx } = usePublicStackCardExport();
  const [isExporting, setIsExporting] = useState(false);
  const handleExportExcel = async () => {
    setIsExporting(true);
    try {
      await exportPublicStackCardsXlsx(
        {
          locationUuid,
          snapshotDate: selectedDate || undefined,
          printedBy: user?.name || undefined,
        },
        info.locationName,
      );
    } catch {
      toast.error("Gagal mengekspor kartu tumpukan.");
    } finally {
      setIsExporting(false);
    }
  };

  // Helper formatter for Date: "dd MMMM yyyy"
  const formatDate = (dateStr: string | null | undefined) => {
    if (!dateStr) return "-";
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return dateStr;

      const options: Intl.DateTimeFormatOptions = {
        day: "2-digit",
        month: "long",
        year: "numeric",
      };
      return date.toLocaleDateString("id-ID", options);
    } catch (e) {
      return dateStr;
    }
  };

  const formatDateTime = (dateStr: string | null | undefined) => {
    if (!dateStr) return "-";
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return dateStr;

      return date.toLocaleString("id-ID", {
        day: "2-digit",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch (e) {
      return dateStr;
    }
  };

  // Helper formatter for Number: "1.000"
  const formatNumber = (num: number | null | undefined) => {
    if (num === null || num === undefined) return "0";
    return num.toLocaleString("id-ID");
  };

  // Render Treatment Execution Date
  const renderTreatmentDate = (dateStr: string | null | undefined) => {
    if (!dateStr || dateStr === "-" || dateStr === "") {
      return <span className="text-slate-450 dark:text-slate-500">-</span>;
    }
    return (
      <span className="font-semibold text-slate-700 dark:text-slate-300">
        {formatDate(dateStr)}
      </span>
    );
  };

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortOrder(sortOrder === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortOrder("desc");
    }
  };

  // Real-time stock is as fresh as the last Odoo sync; CSV data as its snapshot
  const lastUpdatedAt =
    info.dataSource === "REAL_STOCK"
      ? (info.lastSyncAt as string | null)
      : selectedDate;

  const stackCards = stackCardData?.data || [];
  const totalItems = stackCardData?.total || 0;
  const totalPages = stackCardData?.totalPages || 0;
  const summary = stackCardData?.summary || {
    totalSkus: 0,
    totalLots: 0,
    totalQuantity: 0,
    totalQuantum: 0,
  };

  // Sort Stack Cards Client-side for preview accuracy
  const sortedStackCards = [...stackCards].sort((a: any, b: any) => {
    let aVal = a[sortField];
    let bVal = b[sortField];

    if (sortField === "expiredDate" || sortField === "placementDate") {
      aVal = aVal ? new Date(aVal).getTime() : 0;
      bVal = bVal ? new Date(bVal).getTime() : 0;
    }

    if (typeof aVal === "string") {
      return sortOrder === "asc"
        ? aVal.localeCompare(bVal)
        : bVal.localeCompare(aVal);
    }
    if (typeof aVal === "number") {
      return sortOrder === "asc" ? aVal - bVal : bVal - aVal;
    }
    return 0;
  });

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-50 transition-colors duration-200 kartu-tumpukan-page">
      <PublicHeader />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl mx-auto w-full px-4 py-5 md:p-10 space-y-4 md:space-y-6 print:hidden">
        {/* Simple Header Section (Optimized for Screen & Print) */}
        <div className="flex flex-col md:flex-row md:items-end md:justify-between border-b border-slate-200 dark:border-slate-800 pb-5 gap-4 print:border-slate-300">
          <div>
            <div className="flex items-center space-x-2 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2 print:hidden">
              <Link
                href={`/kartu-tumpukan?id=${locationUuid}&pilih=1`}
                className="py-1 underline underline-offset-2 hover:text-blue-600"
              >
                Pilih Lokasi
              </Link>
              <span>/</span>
              <span className="text-blue-600">Kartu Tumpukan</span>
            </div>

            <div className="flex items-center space-x-3">
              <div className="p-2.5 bg-blue-600 text-white rounded-lg shrink-0 print:hidden">
                <MapPin className="h-6 w-6" />
              </div>
              <div className="min-w-0">
                <h1 className="text-2xl sm:text-3xl break-words font-black text-slate-800 dark:text-slate-100 tracking-tight print:text-2xl print:font-bold">
                  {info.locationName}
                </h1>
                {info.warehouse.name && (
                  <span className="text-sm font-bold text-slate-500 dark:text-slate-450 flex items-center mt-1">
                    <WarehouseIcon className="h-4 w-4 mr-1.5 text-slate-400 print:hidden" />
                    Gudang: {info.warehouse.name}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Action Area: Print button and Timestamp */}
          <div className="flex flex-col md:items-end gap-3 md:gap-2">
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 print:hidden">
              <button
                onClick={handleExportExcel}
                disabled={isExporting}
                className="flex items-center justify-center h-11 md:h-10 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold px-4 rounded-xl shadow-xs transition cursor-pointer text-xs disabled:opacity-50"
              >
                {isExporting ? (
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="h-4 w-4 mr-1.5 text-emerald-600" />
                )}
                Export Excel
              </button>
              <button
                onClick={handlePrint}
                className="flex items-center justify-center h-11 md:h-10 bg-slate-800 hover:bg-slate-750 text-white font-bold px-4 rounded-xl shadow-xs transition cursor-pointer text-xs"
              >
                <Printer className="h-4 w-4 mr-1.5" />
                Print
              </button>
              {canPrintQr && (
                <Link
                  href={`/manage-kartu-tumpukan?qr=${locationUuid}`}
                  className="col-span-2 flex items-center justify-center h-11 md:h-10 bg-blue-600 hover:bg-blue-700 text-white font-bold px-4 rounded-xl shadow-xs transition text-xs"
                >
                  <QrCode className="h-4 w-4 mr-1.5" />
                  Cetak QR Code
                </Link>
              )}
            </div>
            {lastUpdatedAt && (
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2 md:py-1.5 rounded-lg flex items-center">
                <Calendar className="h-3.5 w-3.5 mr-2 shrink-0 text-slate-400" />
                <span>
                  Terakhir diperbarui pada:{" "}
                  <strong className="text-slate-800 dark:text-slate-200">
                    {formatDateTime(lastUpdatedAt)}
                  </strong>
                </span>
              </div>
            )}
          </div>
        </div>

        {/* 2 Metric Summary Boxes */}
        <div className="grid grid-cols-2 gap-3 md:gap-4 print:grid-cols-2 print:gap-2">
          {/* Total Kuantitas */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 md:p-5 shadow-xs flex items-center md:space-x-4 print:border-slate-300 print:shadow-none">
            <div className="p-3 bg-teal-50 dark:bg-teal-950/40 text-teal-600 dark:text-teal-400 rounded-xl shrink-0 hidden md:block print:hidden">
              <Box className="h-6 w-6" />
            </div>
            <div>
              <span className="block text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                TOTAL KUANTITAS
              </span>
              <strong className="text-xl md:text-2xl font-black text-slate-850 dark:text-slate-100 print:text-xl">
                {formatNumber(summary.totalQuantity)}{" "}
                <span className="block md:inline text-xs font-semibold text-slate-450 dark:text-slate-500">
                  {stackCards[0]?.uom || "Pack"}
                </span>
              </strong>
            </div>
          </div>

          {/* Total Kuantum */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 md:p-5 shadow-xs flex items-center md:space-x-4 print:border-slate-300 print:shadow-none">
            <div className="p-3 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-xl shrink-0 hidden md:block print:hidden">
              <Scale className="h-6 w-6" />
            </div>
            <div>
              <span className="block text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                TOTAL KUANTUM
              </span>
              <strong className="text-xl md:text-2xl font-black text-slate-850 dark:text-slate-100 print:text-xl">
                {formatNumber(summary.totalQuantum)}{" "}
                <span className="block md:inline text-xs font-semibold text-slate-450 dark:text-slate-550">
                  Kg
                </span>
              </strong>
            </div>
          </div>
        </div>

        {/* Clean, Focus-oriented Data Table */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden flex flex-col print:border-slate-300 print:shadow-none print:rounded-none">
          {/* Inner Search/Filter Panel (Hidden on Print) */}
          <div className="p-4 bg-slate-50/50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between flex-wrap gap-3 print:hidden">
            <div className="relative w-full lg:max-w-sm">
              <input
                type="text"
                placeholder="Cari produk, SKU, atau Lot..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="w-full pl-9 pr-4 py-2.5 lg:py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-base lg:text-xs font-semibold text-slate-700 dark:text-slate-250 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">
              {formatNumber(totalItems)} Baris Data
            </span>
            {/* The table headers sort on wide screens */}
            <select
              aria-label="Urutkan data"
              value={`${sortField}:${sortOrder}`}
              onChange={(e) => {
                const [field, order] = e.target.value.split(":");
                setSortField(field);
                setSortOrder(order as "asc" | "desc");
              }}
              className="lg:hidden h-11 max-w-[60%] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 text-sm font-semibold rounded-lg"
            >
              {MOBILE_SORT_FIELDS.flatMap(([field, label]) => [
                <option key={`${field}:asc`} value={`${field}:asc`}>
                  {label} ▲
                </option>,
                <option key={`${field}:desc`} value={`${field}:desc`}>
                  {label} ▼
                </option>,
              ])}
            </select>
          </div>

          <div className="lg:hidden">
            {dataLoading || sortedStackCards.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm font-semibold text-slate-500 dark:text-slate-400">
                {dataLoading
                  ? "Memuat data kartu tumpukan..."
                  : "Tidak ada data tumpukan untuk lokasi dan tanggal terpilih."}
              </p>
            ) : (
              <StackCardMobileList
                rows={sortedStackCards}
                startNumber={(page - 1) * limit + 1}
                formatDate={formatDate}
                formatNumber={formatNumber}
              />
            )}
          </div>

          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse print:text-[10px]">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-450 dark:text-slate-400 uppercase tracking-wider print:bg-slate-100 print:border-slate-300">
                  <th className="py-3 px-4 text-center w-12">No</th>
                  <th
                    className="py-3 px-4 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 print:hover:bg-transparent max-w-[450px] min-w-[250px]"
                    onClick={() => handleSort("productName")}
                  >
                    Produk{" "}
                    {sortField === "productName" &&
                      (sortOrder === "asc" ? "▲" : "▼")}
                  </th>
                  <th
                    className="py-3 px-4 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 print:hover:bg-transparent"
                    onClick={() => handleSort("sku")}
                  >
                    SKU{" "}
                    {sortField === "sku" && (sortOrder === "asc" ? "▲" : "▼")}
                  </th>
                  <th
                    className="py-3 px-4 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 print:hover:bg-transparent"
                    onClick={() => handleSort("lot")}
                  >
                    Lot{" "}
                    {sortField === "lot" && (sortOrder === "asc" ? "▲" : "▼")}
                  </th>
                  <th
                    className="py-3 px-4 text-center cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 print:hover:bg-transparent"
                    onClick={() => handleSort("shelfLife")}
                  >
                    Umur Simpan (Bulan){" "}
                    {sortField === "shelfLife" &&
                      (sortOrder === "asc" ? "▲" : "▼")}
                  </th>
                  <th
                    className="py-3 px-4 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 print:hover:bg-transparent"
                    onClick={() => handleSort("expiredDate")}
                  >
                    Expired Date / Best Before{" "}
                    {sortField === "expiredDate" &&
                      (sortOrder === "asc" ? "▲" : "▼")}
                  </th>
                  <th
                    className="py-3 px-4 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 print:hover:bg-transparent"
                    onClick={() => handleSort("placementDate")}
                  >
                    Tanggal Penempatan{" "}
                    {sortField === "placementDate" &&
                      (sortOrder === "asc" ? "▲" : "▼")}
                  </th>
                  <th
                    className="py-3 px-4 text-right cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 print:hover:bg-transparent"
                    onClick={() => handleSort("quantity")}
                  >
                    Kuantitas{" "}
                    {sortField === "quantity" &&
                      (sortOrder === "asc" ? "▲" : "▼")}
                  </th>
                  <th
                    className="py-3 px-4 text-right cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 print:hover:bg-transparent"
                    onClick={() => handleSort("quantum")}
                  >
                    Kuantum{" "}
                    {sortField === "quantum" &&
                      (sortOrder === "asc" ? "▲" : "▼")}
                  </th>
                  <th className="py-3 px-4">UoM</th>
                  <th className="py-3 px-4 text-center">Spraying</th>
                  <th className="py-3 px-4 text-center">Fumigasi</th>
                  <th className="py-3 px-4 text-center">Fogging</th>
                  <th className="py-3 px-4">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 print:divide-slate-200">
                {dataLoading ? (
                  <tr>
                    <td
                      colSpan={14}
                      className="py-10 text-center text-xs font-semibold text-slate-400"
                    >
                      <svg
                        className="animate-spin h-5 w-5 text-blue-600 mx-auto mb-2"
                        viewBox="0 0 24 24"
                        fill="none"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="4"
                        ></circle>
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                        ></path>
                      </svg>
                      Memuat data kartu tumpukan...
                    </td>
                  </tr>
                ) : sortedStackCards.length === 0 ? (
                  <tr>
                    <td
                      colSpan={14}
                      className="py-10 text-center text-xs font-semibold text-slate-400"
                    >
                      <Info className="h-6 w-6 text-slate-350 dark:text-slate-650 mx-auto mb-2" />
                      Tidak ada data tumpukan untuk lokasi dan tanggal terpilih.
                    </td>
                  </tr>
                ) : (
                  sortedStackCards.map((row: any, index: number) => {
                    const numberIndex = (page - 1) * limit + index + 1;
                    return (
                      <tr
                        key={row.uuid}
                        className="text-slate-700 dark:text-slate-355 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40 print:hover:bg-transparent print:text-[10px]"
                      >
                        <td className="py-3 px-4 text-center font-bold text-slate-400">
                          {numberIndex}
                        </td>
                        <td
                          className="py-3 px-4 font-bold text-slate-850 dark:text-slate-100 max-w-[450px] min-w-[250px] break-words whitespace-normal"
                          title={row.productName}
                        >
                          {row.productName}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-500">
                          {row.sku}
                        </td>
                        <td className="py-3 px-4 font-semibold">{row.lot}</td>
                        <td className="py-3 px-4 text-center font-semibold">
                          {row.shelfLife !== null && row.shelfLife !== undefined
                            ? row.shelfLife
                            : "-"}
                        </td>
                        <td className="py-3 px-4 font-semibold">
                          {row.expiredDate ? formatDate(row.expiredDate) : "-"}
                        </td>
                        <td className="py-3 px-4 font-semibold">
                          {row.placementDate
                            ? formatDate(row.placementDate)
                            : row.placement || "-"}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-slate-850 dark:text-slate-100">
                          {formatNumber(row.quantity)}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-slate-850 dark:text-slate-100">
                          {formatNumber(row.quantum)}
                        </td>
                        <td className="py-3 px-4 text-slate-500 font-semibold">
                          {row.uom}
                        </td>
                        <td className="py-3 px-4 text-center font-semibold">
                          {renderTreatmentDate(row.spraying)}
                        </td>
                        <td className="py-3 px-4 text-center font-semibold">
                          {renderTreatmentDate(row.fumigasi)}
                        </td>
                        <td className="py-3 px-4 text-center font-semibold">
                          {renderTreatmentDate(row.fogging)}
                        </td>
                        <td
                          className="py-3 px-4 italic text-slate-400 max-w-xs truncate"
                          title={row.keterangan || ""}
                        >
                          {row.keterangan || "-"}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Table Footer / Pagination (Hidden on Print) */}
          {sortedStackCards.length > 0 && (
            <div className="bg-slate-50 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-700 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <span className="text-xs font-semibold text-slate-500">
                Menampilkan{" "}
                <span className="text-slate-800 dark:text-slate-250">
                  {(page - 1) * limit + 1}
                </span>{" "}
                -{" "}
                <span className="text-slate-800 dark:text-slate-250">
                  {Math.min(page * limit, totalItems)}
                </span>{" "}
                dari{" "}
                <span className="text-slate-800 dark:text-slate-250">
                  {totalItems}
                </span>{" "}
                data
              </span>

              <div className="flex flex-wrap items-center gap-2">
                <TablePagination page={page} totalPages={totalPages} onPageChange={setPage} />

                <select
                  value={limit}
                  onChange={(e) => {
                    setLimit(Number(e.target.value));
                    setPage(1);
                  }}
                  className="h-8 lg:ml-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs font-semibold rounded-lg focus:outline-none focus:border-blue-500 cursor-pointer"
                >
                  {[5, 10, 20, 50].map((pageSize) => (
                    <option key={pageSize} value={pageSize}>
                      Tampilkan {pageSize}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>

        <OpnameCalculationCard opname={opname} isLoading={opnameLoading} />
      </main>

      <PrintSheet
        rows={printData?.data || []}
        summary={printData?.summary}
        warehouseName={info.warehouse.name}
        perDate={selectedDate}
        printedBy={user?.name}
      />

      {/* Print-specific style tag */}
      <style jsx global>{`
        @media print {
          @page {
            size: A4 landscape;
            margin: 10mm;
          }
          /* Beat the global dark-theme !important backgrounds */
          html body,
          html.dark body,
          html body .kartu-tumpukan-page,
          html.dark body .kartu-tumpukan-page {
            background-color: white !important;
            color: black !important;
            transition: none !important;
          }
          .kartu-tumpukan-print {
            font-family: Calibri, Carlito, Arial, sans-serif;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .kartu-tumpukan-print thead {
            display: table-header-group;
          }
        }
      `}</style>
    </div>
  );
}

// Sub-component: top bar of every public Kartu Tumpukan screen (hidden on print)
function PublicHeader() {
  const token = useAuthStore((state) => state.token);
  const { theme, toggleTheme } = useTheme();

  return (
    <header className="h-16 flex items-center justify-between px-4 md:px-12 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-50 shadow-xs print:hidden">
      <div className="flex items-center">
        <WarehouseIcon className="h-6 w-6 text-blue-600 mr-2 shrink-0" />
        <span className="text-lg font-black tracking-tight text-slate-800 dark:text-slate-100 uppercase whitespace-nowrap">
          BULOG{" "}
          <span className="text-blue-600 text-xs font-bold font-sans lowercase">
            WMS
          </span>
        </span>
        <span className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-700 mx-3" />
        <span className="hidden sm:inline text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
          Kartu Tumpukan
        </span>
      </div>

      <div className="flex items-center space-x-1 sm:space-x-3">
        <button
          onClick={toggleTheme}
          className="p-2 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition"
          title="Ubah tema"
            aria-label="Ubah tema"
        >
          {theme === "dark" ? (
            <Sun className="h-4.5 w-4.5 text-amber-500" />
          ) : (
            <Moon className="h-4.5 w-4.5" />
          )}
        </button>

        {token ? (
          <Link
            href="/"
            className="flex items-center justify-center bg-blue-600 hover:bg-blue-700 text-white font-bold px-3 sm:px-4 py-2 rounded-xl shadow-md transition cursor-pointer text-xs"
          >
            <LayoutDashboard className="h-4 w-4 mr-1.5" />
            Dashboard
          </Link>
        ) : (
          <Link
            href="/login"
            className="flex items-center justify-center bg-white border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-750 text-slate-700 dark:text-slate-200 font-bold px-3 sm:px-4 py-2 rounded-xl shadow-xs transition cursor-pointer text-xs"
          >
            <LogIn className="h-4 w-4 mr-1.5 text-slate-500" />
            Masuk<span className="hidden sm:inline">&nbsp;Aplikasi</span>
          </Link>
        )}
      </div>
    </header>
  );
}

// Sub-component: message shown when there is no tumpukan to display
function NoticeScreen({ title, message }: { title: string; message?: string }) {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-50">
      <PublicHeader />
      <main className="flex-1 flex flex-col items-center justify-center p-6 text-center">
        <QrCode className="h-12 w-12 text-blue-600 mb-4" />
        <h1 className="text-xl font-black">{title}</h1>
        {message && (
          <p className="mt-2 max-w-sm text-sm text-slate-600 dark:text-slate-400">
            {message}
          </p>
        )}
      </main>
    </div>
  );
}

// Sub-component: latest non-empty Stock Opname calculation for the tumpukan
function OpnameCalculationCard({
  opname,
  isLoading,
}: {
  opname: StackCardOpnameCalculation | null;
  isLoading: boolean;
}) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <Calculator className="h-4.5 w-4.5 text-blue-600 shrink-0" />
          Perhitungan Stock Opname Terakhir
        </h2>
        {opname && (
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {opname.opnameNumber}
            {` · ${opname.status === "DRAFT" ? "Draf, disimpan" : "Selesai"} ${new Date(
              opname.countedAt,
            ).toLocaleDateString(
                "id-ID",
                {
                  day: "2-digit",
                  month: "long",
                  year: "numeric",
                },
              )}`}
          </span>
        )}
      </div>

      {isLoading ? (
        <p className="px-5 py-6 text-xs font-semibold text-slate-400">
          Memuat perhitungan stock opname...
        </p>
      ) : !opname ? (
        <p className="px-5 py-6 text-xs font-semibold text-slate-400">
          Belum ada perhitungan stock opname untuk tumpukan ini.
        </p>
      ) : (
        <div className="p-5 space-y-4">
          <div className="max-w-md">
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {opname.calculations.map((c, i) => (
                  <tr key={i}>
                    <td className="py-1.5 font-mono text-slate-700 dark:text-slate-300">
                      {c.expression.replace(/\s*[*xX]\s*/g, " x ").trim()}
                    </td>
                    <td className="py-1.5 text-right font-semibold text-slate-700 dark:text-slate-300">
                      = {formatOpnameQty(c.result)}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-200 dark:border-slate-700">
                  <td className="py-2 font-bold text-slate-800 dark:text-slate-100">
                    Total Hitung Fisik
                  </td>
                  <td className="py-2 text-right font-black text-slate-800 dark:text-slate-100">
                    {formatOpnameQty(opname.total)}{" "}
                    <span className="text-slate-400 font-semibold">
                      {opname.uom}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="flex items-start gap-2 text-xs">
            <StickyNote className="h-4 w-4 text-amber-500 shrink-0" />
            <span className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
              {opname.note || (
                <span className="italic text-slate-400">
                  Tidak ada catatan tumpukan.
                </span>
              )}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

// Sub-component: printed Kartu Tumpukan, laid out like the official sheet.
// Kanwil, city and signer are not stored yet, so they are left as dotted
// blanks to fill in by hand.
interface PrintSheetProps {
  rows: any[];
  summary?: { totalQuantity: number; totalQuantum: number };
  warehouseName: string;
  perDate: string;
  printedBy?: string;
}

const PRINT_COLUMNS = [
  3.5, 16.3, 6.6, 7.6, 4.6, 6.9, 6.8, 4.8, 6.3, 6.3, 4.2, 6.9, 7.1, 4.9, 7.2,
];

function PrintSheet({
  rows,
  summary,
  warehouseName,
  perDate,
  printedBy,
}: PrintSheetProps) {
  const sheetDate = parseDate(perDate) ?? new Date();
  const sheetDateIso = sheetDate.toISOString();
  const totalQuantity =
    summary?.totalQuantity ??
    rows.reduce((sum, r) => sum + (r.quantity || 0), 0);
  const totalQuantum =
    summary?.totalQuantum ?? rows.reduce((sum, r) => sum + (r.quantum || 0), 0);
  const dots = "..............................";

  const th =
    "border border-black px-1 py-0.5 font-normal text-center align-middle";
  const td = "border border-black px-1 py-0.5 align-middle";

  return (
    <div className="hidden print:block kartu-tumpukan-print text-black">
      <div className="text-center font-bold leading-snug text-[13px] uppercase mb-4">
        <div>Kartu Tumpukan</div>
        <div>Kantor Wilayah {KARTU_TUMPUKAN_KANWIL}</div>
        <div>{warehouseName || dots}</div>
        <div>Per Tanggal {formatPrintDate(sheetDateIso)}</div>
      </div>

      <table className="w-full border-collapse table-fixed text-[11px] leading-tight">
        <colgroup>
          {PRINT_COLUMNS.map((w, i) => (
            <col key={i} style={{ width: `${w}%` }} />
          ))}
        </colgroup>
        <thead className="bg-[#bfc4c9]">
          <tr>
            <th rowSpan={2} className={th}>
              No
            </th>
            <th rowSpan={2} className={th}>
              Produk
            </th>
            <th rowSpan={2} className={th}>
              SKU
            </th>
            <th rowSpan={2} className={th}>
              Lot
            </th>
            <th rowSpan={2} className={th}>
              Umur Simpan
            </th>
            <th rowSpan={2} className={th}>
              Expired Date/Best
            </th>
            <th rowSpan={2} className={th}>
              Tanggal Penempatan
            </th>
            <th rowSpan={2} className={th}>
              Lokasi
            </th>
            <th colSpan={3} className={th}>
              Persediaan Fisik
            </th>
            <th colSpan={3} className={th}>
              Tanggal Perawatan
            </th>
            <th rowSpan={2} className={th}>
              Keterangan
            </th>
          </tr>
          <tr>
            <th className={th}>Kuantitas</th>
            <th className={th}>Kuantum</th>
            <th className={th}>UoM</th>
            <th className={th}>Spraying</th>
            <th className={th}>Fumigasi</th>
            <th className={th}>Fogging</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.uuid} className="break-inside-avoid">
              <td className={`${td} text-right`}>{index + 1}</td>
              <td className={`${td} break-words`}>{row.productName}</td>
              <td className={`${td} break-all`}>{row.sku}</td>
              <td className={`${td} break-all`}>{row.lot}</td>
              <td className={td}>{row.shelfLife ?? ""}</td>
              <td className={td}>{formatPrintDate(row.expiredDate)}</td>
              <td className={td}>
                {row.placementDate
                  ? formatPrintDate(row.placementDate)
                  : row.placement || ""}
              </td>
              <td className={`${td} break-all`}>{row.locationName}</td>
              <td className={`${td} text-right`}>
                {formatPrintNumber(row.quantity)}
              </td>
              <td className={`${td} text-right`}>
                {formatPrintNumber(row.quantum)}
              </td>
              <td className={td}>{row.uom}</td>
              <td className={td}>{formatPrintDate(row.spraying)}</td>
              <td className={td}>{formatPrintDate(row.fumigasi)}</td>
              <td className={td}>{formatPrintDate(row.fogging)}</td>
              <td className={`${td} break-words`}>{row.keterangan || ""}</td>
            </tr>
          ))}
          <tr className="break-inside-avoid">
            <td className={td}></td>
            <td colSpan={7} className={`${td} text-center`}>
              JUMLAH
            </td>
            <td className={`${td} text-right`}>
              {formatPrintNumber(totalQuantity)}
            </td>
            <td className={`${td} text-right`}>
              {formatPrintNumber(totalQuantum)}
            </td>
            <td className={td}></td>
            <td className={td}></td>
            <td className={td}></td>
            <td className={td}></td>
            <td className={td}></td>
          </tr>
        </tbody>
      </table>

      {/* Signature block: right side starts where "Spraying" starts */}
      <div className="flex items-end mt-6 text-[11px] break-inside-avoid">
        <div className="flex-1">Dicetak Oleh : {printedBy || dots}</div>
        <div className="w-[29%] leading-snug">
          <div>
            {KARTU_TUMPUKAN_SIGN_CITY},{" "}
            {sheetDate.toLocaleDateString("id-ID", {
              day: "2-digit",
              month: "long",
              year: "numeric",
            })}
          </div>
          <div className="uppercase">{warehouseName || dots}</div>
          <div className="h-16" />
          <div className="underline">( {dots} )</div>
          <div>Kepala Gudang</div>
        </div>
      </div>
    </div>
  );
}

// Sub-component: other tumpukan in the warehouse of the scanned QR code
function SameWarehouseSelection({ info }: { info: PublicStackCardInfo }) {
  const { locations, isLoading } = usePublicStackCardLocations(info.uuid);
  return (
    <LocationSelectionScreen
      warehouseName={info.warehouse.name}
      locations={locations}
      isLoading={isLoading}
    />
  );
}

// Sub-component: tumpukan of the active warehouse, for signed-in users without a QR code
function ActiveWarehouseSelection() {
  const activeWarehouse = useAuthStore((state) => state.activeWarehouse);
  const { qrLocations, isLoading } = useStackCardQrLocations();
  const locations = qrLocations.flatMap((l) =>
    l.uuid ? [{ uuid: l.uuid, locationName: l.locationName }] : [],
  );
  return (
    <LocationSelectionScreen
      warehouseName={activeWarehouse?.name || "-"}
      locations={locations}
      isLoading={isLoading}
    />
  );
}

// Sub-component: Location selection interface of a single warehouse
interface LocationSelectionScreenProps {
  warehouseName: string;
  locations: PublicStackCardLocation[];
  isLoading: boolean;
}

function LocationSelectionScreen({
  warehouseName,
  locations,
  isLoading: locationsLoading,
}: LocationSelectionScreenProps) {
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Filter locations based on input query
  const filteredLocations = locations.filter((loc) =>
    loc.locationName.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-50 transition-colors duration-200">
      <PublicHeader />

      <main className="flex-1 flex items-start sm:items-center justify-center p-4 sm:p-6">
        <div className="max-w-2xl w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-6 md:p-8 shadow-md space-y-6">
          <div className="text-center space-y-2">
            <h2 className="text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight">
              Pilih Lokasi Kartu Tumpukan
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-450">
              Silakan pilih lokasi tumpukan untuk menampilkan laporan kartu
              tumpukan.
            </p>
          </div>

          <div className="space-y-4">
            <p className="flex items-center text-sm font-bold text-slate-700 dark:text-slate-200">
              <WarehouseIcon className="h-4.5 w-4.5 mr-2 shrink-0 text-slate-400" />
              {warehouseName}
            </p>

            {/* Location Filter Query */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-450 dark:text-slate-500 uppercase tracking-wider">
                Cari Lokasi / Tumpukan
              </label>
              <div className="relative">
                <input
                  type="text"
                  placeholder="Ketik nama lokasi tumpukan..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-base sm:text-sm font-semibold text-slate-750 dark:text-slate-250 rounded-xl focus:outline-none focus:border-blue-500"
                />
                <MapPin className="absolute left-3.5 top-3.5 h-4.5 w-4.5 text-slate-400" />
              </div>
            </div>

            {/* Locations List */}
            <div className="space-y-2">
              <span className="block text-xs font-bold text-slate-450 dark:text-slate-500 uppercase tracking-wider">
                Daftar Lokasi Terbit ({filteredLocations.length})
              </span>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl max-h-[55vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80 bg-slate-50/30 dark:bg-slate-900/50">
                {locationsLoading ? (
                  <div className="p-8 text-center text-xs text-slate-400 font-semibold">
                    <svg
                      className="animate-spin h-5 w-5 text-blue-600 mx-auto mb-2"
                      viewBox="0 0 24 24"
                      fill="none"
                    >
                      <circle
                        className="opacity-25"
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                      ></circle>
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                      ></path>
                    </svg>
                    Memuat daftar lokasi...
                  </div>
                ) : filteredLocations.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400 font-semibold">
                    Tidak ada lokasi tumpukan terbit untuk kriteria ini.
                  </div>
                ) : (
                  filteredLocations.map((loc) => (
                    <Link
                      key={loc.uuid}
                      href={`/kartu-tumpukan?id=${loc.uuid}`}
                      className="w-full text-left px-4 py-3.5 text-sm font-bold text-slate-750 dark:text-slate-250 hover:bg-blue-50/50 dark:hover:bg-slate-800 flex items-center justify-between transition group cursor-pointer"
                    >
                      <span className="flex items-center">
                        <MapPin className="h-4 w-4 mr-2 text-slate-400 group-hover:text-blue-500" />
                        {loc.locationName}
                      </span>
                      <span className="text-[10px] font-black text-blue-600 bg-blue-50 dark:bg-blue-950 px-2 py-0.5 rounded opacity-0 group-hover:opacity-100 transition">
                        Buka Kartu
                      </span>
                    </Link>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
