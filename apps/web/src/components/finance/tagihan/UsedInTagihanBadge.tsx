import { AlertTriangle } from "lucide-react";
import type { DocumentTagihan } from "@bulog-wms/schema";

/** Warns that a document is already part of other Tagihan; it can still be chosen */
export function UsedInTagihanBadge({ tagihans }: { tagihans: DocumentTagihan[] | undefined }) {
  if (!tagihans?.length) return null;
  return (
    <p className="flex items-start gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-2 py-1 text-[11px] font-semibold text-orange-700 dark:border-orange-900/40 dark:bg-orange-950/30 dark:text-orange-300">
      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
      <span className="min-w-0 break-words">
        Sudah diajukan di {tagihans.map((t) => `${t.documentNumber} (${t.type})`).join(", ")}
      </span>
    </p>
  );
}
