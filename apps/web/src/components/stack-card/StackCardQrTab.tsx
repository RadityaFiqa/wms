"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Loader2, Printer, QrCode, Search } from "lucide-react";
import { toast } from "sonner";
import { getGudangName, getTumpukanName } from "@bulog-wms/schema";
import type { StackCardQrLocation } from "@bulog-wms/schema";
import {
  useGenerateStackCardQr,
  useStackCardQrLocations,
} from "@/hooks/useStackCard";
import { useAuthStore } from "@/store/auth";
import TablePagination from "@/components/TablePagination";
import StackCardQrLabel, {
  type QrLabelsPerSheet,
  type StackCardQrLabelItem,
} from "@/components/stack-card/StackCardQrLabel";

const PAGE_SIZE = 10;
const MAX_SELECTION = 500; // GenerateStackCardQrSchema limit

const secondaryButton =
  "inline-flex items-center justify-center h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-sm font-bold text-slate-700 dark:text-slate-200 transition cursor-pointer";
const primaryButton =
  "inline-flex items-center justify-center h-11 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-sm font-bold text-white transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";
const panel =
  "bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm";
const field =
  "h-11 w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 text-sm font-semibold text-slate-700 dark:text-slate-200 rounded-lg focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500";

interface StackCardQrTabProps {
  /** Tumpukan selected on open, from "Cetak QR Code" on the detail page */
  initialLocationUuid?: string;
}

/** Generate and print the QR labels of tumpukan: choose, check the labels, print on A4 */
export default function StackCardQrTab({
  initialLocationUuid,
}: StackCardQrTabProps) {
  const [selected, setSelected] = useState<string[]>(
    initialLocationUuid ? [initialLocationUuid] : [],
  );
  const [items, setItems] = useState<StackCardQrLabelItem[] | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const { qrLocations, error, isLoading } = useStackCardQrLocations();
  const { generateQrCodes } = useGenerateStackCardQr();

  // Only tumpukan that are really in this warehouse's list
  const chosen = qrLocations.filter((l) => l.uuid && selected.includes(l.uuid));

  const handleGenerate = async () => {
    setIsGenerating(true);
    try {
      const codes = await generateQrCodes({
        locationUuids: chosen.map((l) => l.uuid as string),
      });
      const byUuid = new Map(codes.map((c) => [c.locationUuid, c]));
      setItems(
        chosen.flatMap((location) => {
          const code = byUuid.get(location.uuid as string);
          return code ? [{ location, code }] : [];
        }),
      );
      toast.success(`${codes.length} QR Code berhasil dibuat.`);
    } catch (e: any) {
      toast.error(e.response?.data?.message || "Gagal membuat QR Code.");
    } finally {
      setIsGenerating(false);
    }
  };

  if (items) {
    return <LabelPrint items={items} onBack={() => setItems(null)} />;
  }

  return (
    <LocationPicker
      locations={qrLocations}
      isLoading={isLoading}
      hasError={!!error}
      selected={selected}
      onSelectedChange={setSelected}
      chosenCount={chosen.length}
      isGenerating={isGenerating}
      onGenerate={handleGenerate}
    />
  );
}

interface LocationPickerProps {
  locations: StackCardQrLocation[];
  isLoading: boolean;
  hasError: boolean;
  selected: string[];
  onSelectedChange: (uuids: string[]) => void;
  chosenCount: number;
  isGenerating: boolean;
  onGenerate: () => void;
}

function LocationPicker({
  locations,
  isLoading,
  hasError,
  selected,
  onSelectedChange,
  chosenCount,
  isGenerating,
  onGenerate,
}: LocationPickerProps) {
  const [gudang, setGudang] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const gudangs = useMemo(
    () =>
      Array.from(new Set(locations.map((l) => getGudangName(l.locationName)))),
    [locations],
  );
  const term = search.trim().toLowerCase();
  const filtered = locations.filter(
    (l) =>
      (!gudang || getGudangName(l.locationName) === gudang) &&
      (!term ||
        [l.locationName, l.mainProductName, l.mainSku].some((v) =>
          v.toLowerCase().includes(term),
        )),
  );
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const rows = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  const selectable = filtered.flatMap((l) => (l.uuid ? [l.uuid] : []));
  const allSelected =
    selectable.length > 0 && selectable.every((u) => selected.includes(u));
  const toggleAll = () =>
    onSelectedChange(
      allSelected
        ? selected.filter((u) => !selectable.includes(u))
        : Array.from(new Set([...selected, ...selectable])),
    );
  const toggle = (uuid: string) =>
    onSelectedChange(
      selected.includes(uuid)
        ? selected.filter((u) => u !== uuid)
        : [...selected, uuid],
    );

  const tooMany = chosenCount > MAX_SELECTION;

  return (
    <div className="space-y-4">
      <div className={`${panel} p-4 grid grid-cols-1 sm:grid-cols-2 gap-3`}>
        <select
          aria-label="Bangunan"
          value={gudang}
          onChange={(e) => {
            setGudang(e.target.value);
            setPage(1);
          }}
          className={field}
        >
          <option value="">Semua bangunan</option>
          {gudangs.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        <div className="relative">
          <Search className="absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            aria-label="Cari tumpukan"
            placeholder="Cari tumpukan, komoditas, atau SKU..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className={`${field} pl-9`}
          />
        </div>
      </div>

      <div className={`${panel} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                <th className="py-3 px-4 w-12">
                  <input
                    type="checkbox"
                    aria-label="Pilih semua tumpukan hasil filter"
                    checked={allSelected}
                    disabled={selectable.length === 0}
                    onChange={toggleAll}
                    className="h-4.5 w-4.5 accent-blue-600 cursor-pointer"
                  />
                </th>
                <th className="py-3 px-4">Bangunan</th>
                <th className="py-3 px-4">Tumpukan</th>
                <th className="py-3 px-4 min-w-60">Komoditas Utama</th>
                <th className="py-3 px-4">SKU</th>
                <th className="py-3 px-4 text-right">Record</th>
                <th className="py-3 px-4 text-right">Kuantum (Kg)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-10 text-center font-semibold text-slate-500 dark:text-slate-400"
                  >
                    {isLoading
                      ? "Memuat daftar tumpukan..."
                      : hasError
                        ? "Gagal memuat daftar tumpukan. Muat ulang halaman."
                        : "Tumpukan tidak ditemukan. Ubah bangunan atau kata kunci."}
                  </td>
                </tr>
              ) : (
                rows.map((l) => (
                  <tr
                    key={l.uuid ?? l.locationName}
                    onClick={() => l.uuid && toggle(l.uuid)}
                    className={`text-slate-700 dark:text-slate-300 ${
                      l.uuid
                        ? "cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        : "opacity-60"
                    }`}
                  >
                    <td className="py-3 px-4">
                      <input
                        type="checkbox"
                        aria-label={`Pilih ${l.locationName}`}
                        checked={!!l.uuid && selected.includes(l.uuid)}
                        disabled={!l.uuid}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => l.uuid && toggle(l.uuid)}
                        className="h-4.5 w-4.5 accent-blue-600 cursor-pointer disabled:cursor-not-allowed"
                      />
                    </td>
                    <td className="py-3 px-4 font-semibold whitespace-nowrap">
                      {getGudangName(l.locationName)}
                    </td>
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {getTumpukanName(l.locationName)}
                    </td>
                    <td className="py-3 px-4 font-semibold">
                      {l.mainProductName}
                      {l.skuCount > 1 && (
                        <span className="text-slate-500">
                          {" "}
                          + {l.skuCount - 1} SKU lain
                        </span>
                      )}
                      {!l.uuid && (
                        <span className="block text-amber-600 dark:text-amber-400">
                          Lokasi tidak ada di Inventory, QR tidak bisa dibuat.
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono">{l.mainSku}</td>
                    <td className="py-3 px-4 text-right">{l.recordCount}</td>
                    <td className="py-3 px-4 text-right font-bold">
                      {l.totalQuantum.toLocaleString("id-ID")}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-200 dark:border-slate-700 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {filtered.length} tumpukan
          </span>
          <TablePagination
            page={currentPage}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        </div>
      </div>

      <div
        className={`${panel} sticky bottom-3 p-3 flex flex-wrap items-center justify-between gap-3`}
      >
        <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
          {tooMany
            ? `Maksimal ${MAX_SELECTION} tumpukan, terpilih ${chosenCount}`
            : `${chosenCount} tumpukan dipilih`}
        </span>
        <div className="flex flex-wrap gap-2">
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => onSelectedChange([])}
              className={secondaryButton}
            >
              Kosongkan pilihan
            </button>
          )}
          <button
            type="button"
            onClick={onGenerate}
            disabled={chosenCount === 0 || tooMany || isGenerating}
            className={primaryButton}
          >
            {isGenerating ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <QrCode className="h-4 w-4 mr-2" />
            )}
            Generate {chosenCount} QR Code
          </button>
        </div>
      </div>
    </div>
  );
}

interface LabelPrintProps {
  items: StackCardQrLabelItem[];
  onBack: () => void;
}

function LabelPrint({ items, onBack }: LabelPrintProps) {
  const warehouseName = useAuthStore((s) => s.activeWarehouse?.name) || "";
  const [perSheet, setPerSheet] = useState<QrLabelsPerSheet>(4);
  const [skipped, setSkipped] = useState<string[]>([]);

  const printed = items.filter((i) => !skipped.includes(i.code.locationUuid));
  const sheets: StackCardQrLabelItem[][] = [];
  for (let i = 0; i < printed.length; i += perSheet) {
    sheets.push(printed.slice(i, i + perSheet));
  }

  const toggle = (uuid: string) =>
    setSkipped((prev) =>
      prev.includes(uuid) ? prev.filter((u) => u !== uuid) : [...prev, uuid],
    );

  const renderSheet = (sheet: StackCardQrLabelItem[], index: number) => (
    <div key={index} className="stack-qr-sheet bg-[#ffffff]">
      {sheet.map((item) => (
        <StackCardQrLabel
          key={item.code.locationUuid}
          {...item}
          warehouseName={warehouseName}
          perSheet={perSheet}
        />
      ))}
    </div>
  );

  return (
    <div className="space-y-4">
      <div
        className={`${panel} p-4 flex flex-wrap items-center justify-between gap-3`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-slate-700 dark:text-slate-200 mr-1">
            Per lembar A4:
          </span>
          {([4, 6] as const).map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={perSheet === n}
              onClick={() => setPerSheet(n)}
              className={
                perSheet === n
                  ? `${secondaryButton} !border-blue-600 !text-blue-600 dark:!text-blue-400`
                  : secondaryButton
              }
            >
              {n} QR ({n === 4 ? "2 × 2" : "2 × 3"})
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-slate-500 dark:text-slate-400 mr-1">
            {printed.length} label, {sheets.length} lembar
          </span>
          <button type="button" onClick={onBack} className={secondaryButton}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Ubah pilihan
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={printed.length === 0}
            className={primaryButton}
          >
            <Printer className="h-4 w-4 mr-2" />
            Cetak
          </button>
        </div>
      </div>

      <div className={`${panel} p-4 space-y-3`}>
        <h2 className="text-sm font-bold text-slate-800 dark:text-slate-100">
          Label yang dicetak
        </h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-4 max-h-60 overflow-y-auto">
          {items.map(({ location, code }) => (
            <div
              key={code.locationUuid}
              className="flex items-center justify-between gap-2 min-h-11 text-sm font-semibold text-slate-700 dark:text-slate-200"
            >
              <label className="flex items-center gap-2.5 min-w-0 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!skipped.includes(code.locationUuid)}
                  onChange={() => toggle(code.locationUuid)}
                  className="h-4.5 w-4.5 shrink-0 accent-blue-600"
                />
                <span className="truncate">{location.locationName}</span>
              </label>
              <a
                href={code.url}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 text-xs text-blue-600 dark:text-blue-400 hover:underline"
              >
                Buka tautan
              </a>
            </div>
          ))}
        </div>
      </div>

      {sheets.length === 0 ? (
        <p className="py-10 text-center text-sm font-semibold text-slate-500 dark:text-slate-400">
          Pilih minimal satu tumpukan untuk dicetak.
        </p>
      ) : (
        <div className="flex flex-wrap justify-center gap-6">
          {sheets.map((sheet, index) => (
            <figure key={index} className="space-y-2">
              <figcaption className="text-xs font-bold text-slate-500 dark:text-slate-400">
                Halaman {index + 1} dari {sheets.length}
              </figcaption>
              <div
                className="shadow-md border border-slate-200 dark:border-slate-700"
                style={{ zoom: 0.42 }}
              >
                {renderSheet(sheet, index)}
              </div>
            </figure>
          ))}
        </div>
      )}

      {/* Directly under <body>, so printing can hide the rest of the app */}
      {createPortal(
        <div className="stack-qr-print">{sheets.map(renderSheet)}</div>,
        document.body,
      )}

      <style jsx global>{`
        .stack-qr-sheet {
          box-sizing: border-box;
          width: 210mm;
          height: 297mm;
          padding: 10.6mm;
          display: grid;
          grid-template-columns: repeat(2, 92.4mm);
          justify-content: space-between;
          align-content: start;
          row-gap: 4mm;
        }
        .stack-qr-print {
          display: none;
        }
        @media print {
          @page {
            size: A4 portrait;
            margin: 0;
          }
          html body,
          html.dark body {
            background: white !important;
          }
          body > *:not(.stack-qr-print) {
            display: none !important;
          }
          .stack-qr-print {
            display: block;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .stack-qr-print .stack-qr-sheet {
            break-inside: avoid;
            overflow: hidden;
          }
          .stack-qr-print .stack-qr-sheet:not(:last-child) {
            break-after: page;
          }
        }
      `}</style>
    </div>
  );
}
