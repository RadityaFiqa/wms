"use client";

import type { ReactNode } from "react";

interface StackCardMobileListProps {
  rows: any[];
  /** Number of the first row, continuing across pages */
  startNumber: number;
  formatDate: (value: string | null | undefined) => string;
  formatNumber: (value: number | null | undefined) => string;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-slate-800 dark:text-slate-100 break-words">
        {children}
      </dd>
    </div>
  );
}

/** Kartu tumpukan table rows as readable blocks, for screens too narrow for the table */
export default function StackCardMobileList({
  rows,
  startNumber,
  formatDate,
  formatNumber,
}: StackCardMobileListProps) {
  const treatmentDate = (value: string | null | undefined) =>
    value && value !== "-" ? formatDate(value) : "-";

  return (
    <ul className="grid md:grid-cols-2 gap-3 p-3 sm:p-4">
      {rows.map((row, index) => (
        <li
          key={row.uuid}
          className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-4"
        >
          <h3 className="flex gap-2 text-base font-bold leading-snug text-slate-900 dark:text-slate-50">
            <span className="text-slate-400 tabular-nums">
              {startNumber + index}.
            </span>
            <span className="min-w-0 break-words">{row.productName}</span>
          </h3>

          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Field label="Kuantitas">
              <span className="block text-lg font-black tabular-nums">
                {formatNumber(row.quantity)}
              </span>
              {row.uom}
            </Field>
            <Field label="Kuantum">
              <span className="block text-lg font-black tabular-nums">
                {formatNumber(row.quantum)}
              </span>
              Kg
            </Field>
            <Field label="SKU">
              <span className="font-mono">{row.sku}</span>
            </Field>
            <Field label="Lot">{row.lot}</Field>
            <Field label="Expired Date / Best Before">
              {row.expiredDate ? formatDate(row.expiredDate) : "-"}
            </Field>
            <Field label="Umur Simpan">
              {row.shelfLife !== null && row.shelfLife !== undefined
                ? `${row.shelfLife} bulan`
                : "-"}
            </Field>
            <Field label="Tanggal Penempatan">
              {row.placementDate
                ? formatDate(row.placementDate)
                : row.placement || "-"}
            </Field>
          </dl>

          <dl className="grid grid-cols-3 gap-3 border-t border-slate-200 dark:border-slate-700 pt-3">
            <Field label="Spraying">{treatmentDate(row.spraying)}</Field>
            <Field label="Fumigasi">{treatmentDate(row.fumigasi)}</Field>
            <Field label="Fogging">{treatmentDate(row.fogging)}</Field>
          </dl>

          <dl className="border-t border-slate-200 dark:border-slate-700 pt-3">
            <Field label="Keterangan">{row.keterangan || "-"}</Field>
          </dl>
        </li>
      ))}
    </ul>
  );
}
