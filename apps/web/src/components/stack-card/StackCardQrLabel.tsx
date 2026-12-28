import { Layers, Warehouse } from "lucide-react";
import { getGudangName, getTumpukanName } from "@bulog-wms/schema";
import type { StackCardQrCode, StackCardQrLocation } from "@bulog-wms/schema";

/** Labels per A4 sheet: 4 (2 x 2, QR 66 mm) or 6 (2 x 3, QR 44 mm) */
export type QrLabelsPerSheet = 4 | 6;

export interface StackCardQrLabelItem {
  location: StackCardQrLocation;
  code: StackCardQrCode;
}

interface StackCardQrLabelProps extends StackCardQrLabelItem {
  warehouseName: string;
  perSheet: QrLabelsPerSheet;
}

/** Long building or tumpukan codes shrink instead of being cut off */
const codeSize = (code: string, big: boolean) => {
  const base = big ? 23 : 17;
  return code.length <= 9 ? base : Math.max(10, (base * 9) / code.length);
};

/**
 * Printed label of one tumpukan. Sizes are fixed (92.4 mm wide) so the QR prints to scale.
 * Uses bg-[#ffffff] because the dark theme overrides bg-white, also on paper.
 */
export default function StackCardQrLabel({
  location,
  code,
  warehouseName,
  perSheet,
}: StackCardQrLabelProps) {
  const big = perSheet === 4;
  const codes = [
    {
      label: "No. Bangunan",
      value: getGudangName(location.locationName),
      Icon: Warehouse,
    },
    {
      label: "No. Tumpukan",
      value: getTumpukanName(location.locationName),
      Icon: Layers,
    },
  ];

  return (
    <article
      className="stack-qr-label flex flex-col overflow-hidden border border-[#0b3f82] bg-[#ffffff] text-[#0f1f38]"
      style={{ width: "92.4mm", height: big ? "135.7mm" : "89.2mm" }}
    >
      <div
        className={`flex shrink-0 items-center justify-between ${big ? "h-[50px] px-4" : "h-[34px] px-2.5"}`}
      >
        {/* The file has wide empty margins: crop to the logo itself (62.6% x 51%) */}
        <div
          className="relative shrink-0 overflow-hidden"
          style={{ height: big ? 42 : 30, aspectRatio: "1614 / 498" }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- must be loaded before printing */}
          <img
            src="/logo-bulog.png"
            alt="Logo BULOG"
            className="absolute max-w-none"
            style={{ width: "159.6%", left: "-29.8%", top: "-47.6%" }}
          />
        </div>
        <span
          className={`font-extrabold tracking-wide text-[#0b3f82] ${big ? "text-xs" : "text-[11px]"}`}
        >
          KARTU TUMPUKAN
        </span>
      </div>

      <div
        className={`flex shrink-0 items-center border-b-[3px] border-[#f5a11c] bg-[#0b3f82] font-extrabold leading-tight text-white ${big ? "min-h-[46px] px-4 text-lg" : "min-h-8 px-2.5 text-sm"}`}
      >
        {warehouseName}
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center">
        {/* eslint-disable-next-line @next/next/no-img-element -- data URL */}
        <img
          src={code.qrDataUrl}
          alt={`QR Code tumpukan ${location.locationName}`}
          style={{ width: big ? "66mm" : "44mm", height: big ? "66mm" : "44mm" }}
        />
      </div>

      <div
        className={`grid shrink-0 grid-cols-2 items-center gap-2 bg-[#e8f0fa] ${big ? "h-[60px] px-4" : "h-11 px-2.5"}`}
      >
        {codes.map(({ label, value, Icon }) => (
          <div key={label} className="flex min-w-0 items-center gap-2">
            <span
              className={`flex shrink-0 items-center justify-center rounded-lg bg-[#0b3f82] text-white ${big ? "h-9 w-9" : "h-[26px] w-[26px]"}`}
            >
              <Icon className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0">
              <span className="block whitespace-nowrap text-[11px] font-semibold leading-tight text-[#3d5371]">
                {label}
              </span>
              <span
                className="block break-all font-extrabold leading-tight text-[#082c62]"
                style={{ fontSize: codeSize(value, big) }}
              >
                {value}
              </span>
            </span>
          </div>
        ))}
      </div>

      <div
        className={`flex shrink-0 flex-col justify-center gap-0.5 ${big ? "h-[66px] px-4" : "h-[54px] px-2.5"}`}
      >
        <div
          className={`line-clamp-2 font-bold leading-tight ${big ? "text-[13px]" : "text-xs"}`}
        >
          {location.mainProductName}
        </div>
        <div className="text-xs leading-tight text-[#3d5371]">
          SKU{" "}
          <strong className="font-mono text-[#0f1f38]">{location.mainSku}</strong>
          {location.skuCount > 1 && ` + ${location.skuCount - 1} SKU lain`}
        </div>
      </div>

      {big && (
        <div className="flex h-[30px] shrink-0 items-center bg-[#0b3f82] px-4 text-xs font-semibold text-white">
          Pindai untuk melihat stok terbaru
        </div>
      )}
    </article>
  );
}
