import { RefreshCw } from "lucide-react";
import type { OdooSyncPhase, OdooSyncProgress } from "@/hooks/useOdooAccount";

const PHASE_LABELS: Record<OdooSyncPhase, string> = {
  CONNECTING: "Menghubungkan ke Odoo",
  FETCHING_DOCUMENTS: "Mengambil dokumen",
  REFRESHING_DOCUMENTS: "Memperbarui dokumen yang masih terbuka",
  FETCHING_INVENTORY: "Mengambil data persediaan stok",
  SAVING: "Menyimpan data",
};

const COMMODITY_PHASES: OdooSyncPhase[] = [
  "CONNECTING",
  "FETCHING_DOCUMENTS",
  "REFRESHING_DOCUMENTS",
  "FETCHING_INVENTORY",
  "SAVING",
];
const NON_COMMODITY_PHASES: OdooSyncPhase[] = [
  "CONNECTING",
  "FETCHING_DOCUMENTS",
  "REFRESHING_DOCUMENTS",
];

interface OdooSyncProgressBarProps {
  /** Empty right after the click, before the server reports progress */
  progress?: OdooSyncProgress | null;
  isNonCommodity: boolean;
}

export function OdooSyncProgressBar({
  progress,
  isNonCommodity,
}: OdooSyncProgressBarProps) {
  const phases = isNonCommodity ? NON_COMMODITY_PHASES : COMMODITY_PHASES;
  const phase = progress?.phase ?? "CONNECTING";
  const total = progress?.total ?? null;
  const processed = progress?.processed ?? 0;
  const percent = total
    ? Math.min(100, Math.round((processed / total) * 100))
    : null;

  return (
    <div className="p-3.5 bg-blue-50 dark:bg-blue-950/20 rounded-xl border border-blue-200 dark:border-blue-900/40 text-xs space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="font-bold text-blue-800 dark:text-blue-300 flex items-center">
          <RefreshCw className="h-3.5 w-3.5 mr-1.5 shrink-0 animate-spin" />
          {PHASE_LABELS[phase]}
        </span>
        <span className="text-[10px] font-semibold text-blue-700 dark:text-blue-400 shrink-0">
          Tahap {phases.indexOf(phase) + 1}/{phases.length}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={PHASE_LABELS[phase]}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        className="h-2 rounded-full bg-blue-100 dark:bg-blue-950 overflow-hidden"
      >
        <div
          className={`h-full rounded-full bg-blue-600 transition-all duration-500 ${
            percent === null ? "w-full animate-pulse opacity-50" : ""
          }`}
          style={percent === null ? undefined : { width: `${percent}%` }}
        />
      </div>
      {total !== null && (
        <div className="flex justify-between font-mono text-[11px] text-blue-700 dark:text-blue-400">
          <span>
            {processed.toLocaleString("id-ID")} /{" "}
            {total.toLocaleString("id-ID")}
          </span>
          <span>{percent}%</span>
        </div>
      )}
    </div>
  );
}
