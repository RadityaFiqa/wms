"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Loader2, PenLine, RefreshCw } from "lucide-react";
import PdfViewer from "@/components/PdfViewer";
import type { LivePreviewStatus } from "@/hooks/useDocumentLivePreview";

interface DocumentLivePreviewProps {
  url: string | null;
  status: LivePreviewStatus;
  error: string | null;
  updatedAt: Date | null;
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  onRefresh: () => void;
  /** Shown under the header, e.g. that PDF attachments are left out */
  note?: string;
}

function StatusBadge({ status, updatedAt }: { status: LivePreviewStatus; updatedAt: Date | null }) {
  if (status === "rendering") {
    return (
      <span className="inline-flex items-center text-[11px] font-semibold text-blue-600">
        <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> Memperbarui...
      </span>
    );
  }
  if (status === "waiting") {
    return (
      <span className="inline-flex items-center text-[11px] font-semibold text-slate-500">
        <PenLine className="h-3.5 w-3.5 mr-1" /> Menunggu selesai mengetik...
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="inline-flex items-center text-[11px] font-semibold text-rose-600">
        <AlertTriangle className="h-3.5 w-3.5 mr-1" /> Gagal
      </span>
    );
  }
  if (status === "ready" && updatedAt) {
    return (
      <span className="inline-flex items-center text-[11px] font-semibold text-emerald-600">
        <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
        {updatedAt.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
      </span>
    );
  }
  return null;
}

/** Live PDF preview of the form being filled, refreshed as the user types */
export default function DocumentLivePreview({
  url,
  status,
  error,
  updatedAt,
  enabled,
  onToggle,
  onRefresh,
  note,
}: DocumentLivePreviewProps) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center">
            <Eye className="h-4 w-4 text-blue-600 mr-2" />
            Live Preview
          </h3>
          {enabled && <StatusBadge status={status} updatedAt={updatedAt} />}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {enabled && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={status === "rendering"}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              title="Perbarui sekarang"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggle(!enabled)}
            className="inline-flex items-center px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {enabled ? <EyeOff className="h-3.5 w-3.5 mr-1" /> : <Eye className="h-3.5 w-3.5 mr-1" />}
            {enabled ? "Matikan" : "Aktifkan"}
          </button>
        </div>
      </div>

      {note && enabled && <p className="text-[11px] text-slate-500 dark:text-slate-400">{note}</p>}

      {enabled && error && (
        <div className="text-xs text-rose-700 bg-rose-50 dark:bg-rose-950/20 dark:text-rose-300 border border-rose-100 dark:border-rose-900/40 rounded-xl px-3 py-2">
          {error}
        </div>
      )}

      {!enabled ? (
        <div className="py-10 text-center text-xs text-slate-400">
          Live preview dimatikan. Aktifkan untuk melihat dokumen saat mengisi form.
        </div>
      ) : url ? (
        <div className={`transition-opacity ${status === "rendering" ? "opacity-70" : ""}`}>
          <PdfViewer url={url} keepContentWhileLoading showThumbnails={false} />
        </div>
      ) : (
        <div className="py-16 flex flex-col items-center text-xs text-slate-400 space-y-2">
          {status === "error" ? (
            <span>Preview belum tersedia.</span>
          ) : (
            <>
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
              <span>Menyiapkan preview pertama...</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
