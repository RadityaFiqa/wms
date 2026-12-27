"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, ChevronRight, Info, MapPin, Search } from "lucide-react";
import type { ClientReconciliation, ClientReconciliationTotals } from "@bulog-wms/schema";
import { ClientAdjustmentsTable } from "@/components/reconciliation/ClientAdjustmentsTable";
import { PendingGateOperationsTable } from "@/components/reconciliation/PendingGateOperationsTable";
import { useClientReconciliation } from "@/hooks/useReconciliation";
import {
  formatQuantity,
  formatSecondaryQty,
  formatSignedQuantity,
  getSecondaryQty,
} from "@/lib/quantity";

type Quantities = Pick<
  ClientReconciliationTotals,
  "pendingIncoming" | "pendingOutgoing" | "adjustmentQty" | "stockDifference"
>;
type UnitTotal = Quantities & { uom: string };

/** Products use different units, so a client is totalled per unit of its products */
function totalsPerUnit(client: ClientReconciliation): UnitTotal[] {
  const totals = new Map<string, UnitTotal>();
  for (const p of client.products) {
    const key = p.uom.toLowerCase();
    const total = totals.get(key) ?? {
      uom: p.uom,
      pendingIncoming: 0,
      pendingOutgoing: 0,
      adjustmentQty: 0,
      stockDifference: 0,
    };
    total.pendingIncoming += p.pendingIncoming;
    total.pendingOutgoing += p.pendingOutgoing;
    total.adjustmentQty += p.adjustmentQty;
    total.stockDifference += p.stockDifference;
    totals.set(key, total);
  }
  return Array.from(totals.values());
}

/** Same columns, signs and colours as the By Product tab */
const signedColor = (qty: number) => (qty > 0 ? IN_COLOR : OUT_COLOR);
const COLUMNS: {
  key: keyof Quantities;
  label: string;
  color: (qty: number) => string;
  format: (qty: number) => string;
}[] = [
  { key: "pendingIncoming", label: "Pending Masuk", color: () => IN_COLOR, format: (q) => `+${formatQuantity(q)}` },
  { key: "pendingOutgoing", label: "Pending Keluar", color: () => OUT_COLOR, format: (q) => `-${formatQuantity(q)}` },
  { key: "adjustmentQty", label: "Adjustment Qty", color: signedColor, format: formatSignedQuantity },
  {
    key: "stockDifference",
    label: "Stock Difference",
    color: () => "text-amber-600 dark:text-amber-400",
    format: formatQuantity,
  },
];

const NUMBER_CELL = "px-4 py-3 text-right whitespace-nowrap";
const IN_COLOR = "text-emerald-600 dark:text-emerald-400";
const OUT_COLOR = "text-red-600 dark:text-red-400";

interface ClientReconciliationTableProps {
  productId: string;
  locationId: string;
}

/** Pending gate quantities summarised as client -> product -> stack location */
export function ClientReconciliationTable({ productId, locationId }: ClientReconciliationTableProps) {
  const { clients, isLoading, error } = useClientReconciliation({ productId, locationId });
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return clients
      .filter((c) => (c.name ?? "Tanpa client").toLowerCase().includes(term))
      .map((client) => {
        const totals = totalsPerUnit(client);
        return { client, totals, size: totals.reduce(
            (sum, t) =>
              sum +
              getSecondaryQty(t.pendingIncoming + t.pendingOutgoing + Math.abs(t.adjustmentQty), t.uom),
            0,
          ) };
      })
      .sort((a, b) => b.size - a.size);
  }, [clients, search]);

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden w-full">
      <div className="flex flex-col lg:flex-row lg:items-center gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
        <p className="flex items-start gap-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400 lg:flex-1">
          <Info className="h-4 w-4 shrink-0 text-blue-500" />
          <span>
            Selisih stok di tab By Product, dirinci per client: gate operation pending ditambah selisih dokumen ERP yang
            sudah done (Adjustment Qty). Produk tanpa selisih tidak ditampilkan. Nama client mengikuti gate operation,
            atau partner dokumen ERP kalau di tiketnya kosong.
          </span>
        </p>
        <div className="relative lg:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="search"
            aria-label="Cari client"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari client..."
            className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl pl-9 pr-3 py-2 text-sm focus:outline-none focus:border-blue-500"
          />
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-sm">
          <thead className="bg-slate-50 dark:bg-slate-850/80 border-b border-slate-200 dark:border-slate-800">
            <tr className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
              <th className="px-4 py-3">Client / Produk / Lokasi</th>
              <th className={NUMBER_CELL}>Tiket</th>
              {COLUMNS.map((c) => (
                <th key={c.key} className={NUMBER_CELL}>
                  {c.label}
                </th>
              ))}
              <th className={NUMBER_CELL}>Belum Ada Dokumen</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-6 py-16 text-center text-slate-400 font-medium">
                  {isLoading
                    ? "Memuat ringkasan client..."
                    : error
                      ? "Gagal memuat ringkasan client."
                      : search
                        ? "Client tidak ditemukan."
                        : "Tidak ada selisih stok."}
                </td>
              </tr>
            )}
            {rows.map(({ client, totals }) => {
              const clientKey = `c:${client.key}`;
              const clientOpen = expanded.has(clientKey);
              return (
                <React.Fragment key={clientKey}>
                  <tr className={clientOpen ? "bg-blue-50/40 dark:bg-blue-950/20" : ""}>
                    <td className="px-4 py-3">
                      <ToggleLabel open={clientOpen} onToggle={() => toggle(clientKey)}>
                        <span className="font-bold text-slate-800 dark:text-slate-100">
                          {client.name ?? "Tanpa client"}
                        </span>
                        <span className="block text-xs text-slate-500 dark:text-slate-400">
                          {client.products.length} produk
                        </span>
                      </ToggleLabel>
                    </td>
                    <td className={`${NUMBER_CELL} text-slate-700 dark:text-slate-300`}>{client.ticketCount}</td>
                    <QuantityCells totals={totals} />
                    <WithoutDocumentCell count={client.withoutDocument} />
                  </tr>

                  {clientOpen &&
                    client.products.map((product) => {
                      const productKey = `${clientKey}|${product.uuid}`;
                      const productOpen = expanded.has(productKey);
                      return (
                        <React.Fragment key={productKey}>
                          <tr className="bg-slate-50/50 dark:bg-slate-800/20">
                            <td className="pl-10 pr-4 py-2.5">
                              <ToggleLabel open={productOpen} onToggle={() => toggle(productKey)}>
                                <span className="font-semibold text-slate-700 dark:text-slate-200">{product.name}</span>
                                <span className="block font-mono text-[11px] text-slate-400">{product.sku}</span>
                              </ToggleLabel>
                            </td>
                            <td className={`${NUMBER_CELL} text-slate-600 dark:text-slate-300`}>{product.ticketCount}</td>
                            <QuantityCells totals={[product]} />
                            <WithoutDocumentCell count={product.withoutDocument} />
                          </tr>

                          {productOpen &&
                            product.locations.map((location) => {
                              const locationKey = `${productKey}|${location.uuid ?? ""}`;
                              const locationOpen = expanded.has(locationKey);
                              return (
                                <React.Fragment key={locationKey}>
                                  <tr>
                                    <td className="pl-16 pr-4 py-2.5">
                                      <ToggleLabel open={locationOpen} onToggle={() => toggle(locationKey)}>
                                        <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                                          <MapPin className="h-3.5 w-3.5 shrink-0 text-blue-500" />
                                          {location.name ?? "Belum ada lokasi"}
                                        </span>
                                      </ToggleLabel>
                                    </td>
                                    <td className={`${NUMBER_CELL} text-slate-600 dark:text-slate-300`}>
                                      {location.ticketCount}
                                    </td>
                                    <QuantityCells totals={[{ ...location, uom: product.uom }]} />
                                    <WithoutDocumentCell count={location.withoutDocument} />
                                  </tr>
                                  {locationOpen && (
                                    <tr>
                                      <td colSpan={7} className="px-6 py-3 bg-slate-50/40 dark:bg-slate-900/40">
                                        <div className="space-y-3">
                                          {location.lines.length > 0 && (
                                            <PendingGateOperationsTable lines={location.lines} uom={product.uom} />
                                          )}
                                          {location.adjustments.length > 0 && (
                                            <ClientAdjustmentsTable
                                              adjustments={location.adjustments}
                                              uom={product.uom}
                                            />
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  )}
                                </React.Fragment>
                              );
                            })}
                        </React.Fragment>
                      );
                    })}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ToggleLabel({
  open,
  onToggle,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex items-center gap-2 w-full text-left cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-blue-500"
    >
      <ChevronRight
        className={`h-4 w-4 shrink-0 transition-transform duration-200 ${open ? "rotate-90 text-blue-500" : "text-slate-400"}`}
      />
      <span className="min-w-0">{children}</span>
    </button>
  );
}

/** One line per unit, with the weight or volume below it */
function QuantityCells({ totals }: { totals: UnitTotal[] }) {
  return (
    <>
      {COLUMNS.map((column) => {
        const shown = totals.filter((t) => t[column.key] !== 0);
        return (
          <td key={column.key} className={`${NUMBER_CELL} space-y-1`}>
            {shown.length === 0 && <span className="text-slate-400">-</span>}
            {shown.map((t) => (
              <div key={t.uom}>
                <span className={`font-bold ${column.color(t[column.key])}`}>{column.format(t[column.key])}</span>{" "}
                <span className="text-xs text-slate-400">{t.uom}</span>
                <div className="text-xs text-slate-400 dark:text-slate-500">
                  {formatSecondaryQty(t[column.key], t.uom)}
                </div>
              </div>
            ))}
          </td>
        );
      })}
    </>
  );
}

function WithoutDocumentCell({ count }: { count: number }) {
  return (
    <td className={NUMBER_CELL}>
      {count > 0 ? (
        <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
          <AlertTriangle className="h-3.5 w-3.5" />
          {count} baris
        </span>
      ) : (
        <span className="text-slate-400">-</span>
      )}
    </td>
  );
}
