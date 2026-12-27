"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  Circle,
  Eye,
  ClipboardCheck,
  FileDown,
  FileSignature,
  FileSpreadsheet,
  FileStack,
  FileText,
  FlaskConical,
  IdCard,
  Layers,
  Loader2,
  Play,
  ReceiptText,
  RefreshCw,
  X,
} from "lucide-react";
import {
  TAGIHAN_PURPOSE_LABELS,
  isReprocessTagihanType,
  type TagihanGeneratedDocumentItem,
  type TagihanReportType,
} from "@bulog-wms/schema";
import PdfViewer from "@/components/PdfViewer";
import { generateTagihanKtp, getTagihanDocumentUrl, useTagihanKtp } from "@/hooks/useTagihanDocuments";
import { generateTagihanReport, useTagihanReportsStatus } from "@/hooks/useTagihan";

interface TagihanDocumentsPanelProps {
  tagihanUuid: string;
  tagihanType: string;
  /** Cost component names, printed as columns of the Tanda Terima */
  costColumns: string[];
  hasErpDocuments: boolean;
  documents: TagihanGeneratedDocumentItem[];
  isLoading: boolean;
  /** Surat Permohonan & Tanda Terima need update access */
  canGenerate: boolean;
  /** Unsaved edits would not be in the documents, so generating waits for save */
  isEditing: boolean;
  /** Receiving documents that need a Form Kualitas (Rebagging/Reproses) */
  receivingDocuments: Array<{ uuid: string; documentNumber: string }>;
  onGenerateSurat: () => void;
  onGenerateTandaTerima: () => void;
  onGenerateBeritaAcara: () => void;
  onGenerateFormKualitas: (documentUuids: string[]) => void;
  onMerge: () => void;
  onFilesChange: () => void;
}

type RowStatus = "NONE" | "RUNNING" | "DONE" | "FAILED";

const STAGE_LABELS: Record<string, string> = {
  PENDING: "Menunggu antrean",
  PREPARING: "Menyiapkan",
  RENDERING: "Mengisi data",
  CONVERTING: "Konversi ke PDF",
  DOWNLOADING: "Mengunduh dari Odoo",
  OPTIMIZING: "Mengatur halaman",
  MERGING: "Menyusun dokumen",
  SAVING: "Menyimpan file",
};

const REPORTS: Array<{ type: TagihanReportType; title: string; icon: React.ReactNode }> = [
  { type: "ODOO_REPORT_PDF", title: "Laporan Asli Odoo", icon: <FileDown className="h-4 w-4" /> },
  { type: "COMMODITY_RECAP_EXCEL", title: "Rekapitulasi Excel", icon: <FileSpreadsheet className="h-4 w-4" /> },
  { type: "COMMODITY_RECAP_PDF", title: "Rekapitulasi PDF", icon: <FileText className="h-4 w-4" /> },
];

const actionClass =
  "px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-emerald-500 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

const formatDateTime = (value: string) =>
  new Date(value).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });

const docStatus = (doc?: TagihanGeneratedDocumentItem): RowStatus =>
  !doc ? "NONE" : doc.status === "GENERATED" ? "DONE" : doc.status === "FAILED" ? "FAILED" : "RUNNING";

/** One place to generate, follow and download every document and report of a Tagihan */
export function TagihanDocumentsPanel({
  tagihanUuid,
  tagihanType,
  costColumns,
  hasErpDocuments,
  documents,
  isLoading,
  canGenerate,
  isEditing,
  receivingDocuments,
  onGenerateSurat,
  onGenerateTandaTerima,
  onGenerateBeritaAcara,
  onGenerateFormKualitas,
  onMerge,
  onFilesChange,
}: TagihanDocumentsPanelProps) {
  const { reportsStatus, refresh } = useTagihanReportsStatus(tagihanUuid);
  const [requesting, setRequesting] = useState<TagihanReportType | null>(null);
  const [preview, setPreview] = useState<{ url: string; title: string } | null>(null);

  const [makingKtp, setMakingKtp] = useState(false);
  const { ktp, error: ktpError } = useTagihanKtp(
    tagihanUuid,
    documents.find((d) => d.purpose === "TANDA_TERIMA" && d.status === "GENERATED")?.uuid,
  );

  const requestKtp = async () => {
    setMakingKtp(true);
    try {
      await generateTagihanKtp(tagihanUuid);
      toast.success("Dokumen KTP buruh selesai dibuat.");
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Gagal membuat dokumen KTP buruh.");
    } finally {
      setMakingKtp(false);
    }
  };

  const reports =
    tagihanType === "LOADING" || tagihanType === "UNLOADING"
      ? REPORTS
      : isReprocessTagihanType(tagihanType)
        ? REPORTS.filter((r) => r.type === "ODOO_REPORT_PDF")
        : [];

  const openFile = async (doc: TagihanGeneratedDocumentItem, kind: "preview" | "pdf" | "docx") => {
    try {
      const url = await getTagihanDocumentUrl(tagihanUuid, doc.uuid, kind);
      if (kind === "preview") setPreview({ url, title: doc.title });
      else window.open(url, "_blank");
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Gagal membuka file.");
    }
  };

  const requestReport = async (type: TagihanReportType) => {
    setRequesting(type);
    try {
      const res = await generateTagihanReport(tagihanUuid, type);
      if (res?.isCached && res?.file?.downloadUrl) window.open(res.file.downloadUrl, "_blank");
      refresh();
      onFilesChange();
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Gagal memproses permintaan laporan.");
    } finally {
      setRequesting(null);
    }
  };

  const fileActions = (doc: TagihanGeneratedDocumentItem) => (
    <>
      <button type="button" onClick={() => openFile(doc, "preview")} className={actionClass}>
        <Eye className="h-3.5 w-3.5" /> Lihat
      </button>
      <button type="button" onClick={() => openFile(doc, "pdf")} className={actionClass}>
        <FileDown className="h-3.5 w-3.5" /> PDF
      </button>
      <button type="button" onClick={() => openFile(doc, "docx")} className={actionClass}>
        <FileDown className="h-3.5 w-3.5" /> DOCX
      </button>
    </>
  );

  /** Status follows the newest run; the files come from the newest successful one */
  const documentRow = (
    title: string,
    icon: React.ReactNode,
    runs: TagihanGeneratedDocumentItem[],
    onGenerate: () => void,
    idleDetail?: string,
  ) => {
    const latest = runs[0];
    const ready = runs.find((d) => d.status === "GENERATED");
    const status = docStatus(latest);
    return (
      <PanelRow
        key={title}
        title={title}
        icon={icon}
        status={status}
        detail={
          status === "RUNNING"
            ? `${STAGE_LABELS[latest.stage ?? ""] ?? "Memproses"} · ${latest.progress}%`
            : !latest
              ? idleDetail
              : `No. ${latest.documentNumber} · ${formatDateTime(latest.generatedAt)}`
        }
        progress={status === "RUNNING" ? latest.progress : undefined}
        error={status === "FAILED" ? latest.errorMessage : null}
      >
        {ready && fileActions(ready)}
        {canGenerate && (
          <GenerateButton again={!!latest} disabled={isEditing || status === "RUNNING"} onClick={onGenerate} />
        )}
      </PanelRow>
    );
  };

  const formRuns = receivingDocuments.map((document) => {
    const runs = documents.filter((d) => d.purpose === "FORM_KUALITAS" && d.documentReferenceUuid === document.uuid);
    return { ...document, latest: runs[0], ready: runs.find((d) => d.status === "GENERATED") };
  });
  const formsReady = formRuns.filter((f) => f.ready).length;
  const formStatus: RowStatus = formRuns.some((f) => docStatus(f.latest) === "RUNNING")
    ? "RUNNING"
    : formRuns.some((f) => docStatus(f.latest) === "FAILED")
      ? "FAILED"
      : formRuns.length > 0 && formsReady === formRuns.length
        ? "DONE"
        : "NONE";
  const formsLeft = formRuns.filter((f) => !f.ready);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
          <FileStack className="h-5 w-5 text-emerald-600" />
          Dokumen &amp; Laporan
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          {isEditing
            ? "Simpan perubahan tagihan terlebih dahulu untuk membuat dokumen."
            : "Semua hasil juga tersimpan di Supporting Files."}
        </p>
        </div>
        <button type="button" disabled={isEditing} onClick={onMerge} className={actionClass}>
          <Layers className="h-3.5 w-3.5" /> Gabungkan Dokumen
        </button>
      </div>

      {isLoading ? (
        <div className="py-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-600" /> Memuat dokumen...
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {documentRow(
            TAGIHAN_PURPOSE_LABELS.SURAT_PERMOHONAN,
            <FileSignature className="h-4 w-4" />,
            documents.filter((d) => d.purpose === "SURAT_PERMOHONAN"),
            onGenerateSurat,
          )}

          {isReprocessTagihanType(tagihanType) && (
            <>
              {documentRow(
                TAGIHAN_PURPOSE_LABELS.BERITA_ACARA_RAMPUNG,
                <ClipboardCheck className="h-4 w-4" />,
                documents.filter((d) => d.purpose === "BERITA_ACARA_RAMPUNG"),
                onGenerateBeritaAcara,
              )}
              <PanelRow
                title={TAGIHAN_PURPOSE_LABELS.FORM_KUALITAS}
                icon={<FlaskConical className="h-4 w-4" />}
                status={formStatus}
                detail={
                  formRuns.length > 0
                    ? `${formsReady} dari ${formRuns.length} dokumen penerimaan dibuat`
                    : "Belum ada dokumen penerimaan beras"
                }
              >
                {canGenerate && (
                  <GenerateButton
                    again={formsLeft.length === 0 && formRuns.length > 0}
                    disabled={isEditing || formRuns.length === 0}
                    onClick={() =>
                      onGenerateFormKualitas((formsLeft.length > 0 ? formsLeft : formRuns).map((f) => f.uuid))
                    }
                  />
                )}
              </PanelRow>
              {formRuns.some((f) => f.latest) && (
                <li>
                  <details className="group">
                    <summary className="px-6 py-2 pl-14 text-[11px] font-bold text-slate-500 cursor-pointer list-none flex items-center gap-1.5">
                      <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
                      Form per dokumen penerimaan
                    </summary>
                    <ul className="pl-8 divide-y divide-slate-100 dark:divide-slate-800">
                      {formRuns.map((f) => {
                        const status = docStatus(f.latest);
                        return (
                          <PanelRow
                            key={f.uuid}
                            title={f.documentNumber}
                            status={status}
                            detail={f.latest && formatDateTime(f.latest.generatedAt)}
                            progress={status === "RUNNING" ? f.latest.progress : undefined}
                            error={status === "FAILED" ? f.latest.errorMessage : null}
                          >
                            {f.ready && fileActions(f.ready)}
                            {canGenerate && (
                              <GenerateButton
                                again={!!f.latest}
                                disabled={isEditing || status === "RUNNING"}
                                onClick={() => onGenerateFormKualitas([f.uuid])}
                              />
                            )}
                          </PanelRow>
                        );
                      })}
                    </ul>
                  </details>
                </li>
              )}
            </>
          )}

          {documentRow(
            TAGIHAN_PURPOSE_LABELS.TANDA_TERIMA,
            <ReceiptText className="h-4 w-4" />,
            documents.filter((d) => d.purpose === "TANDA_TERIMA"),
            onGenerateTandaTerima,
            costColumns.length > 0 ? `Kolom biaya: ${costColumns.join(", ")}` : undefined,
          )}

          <PanelRow
            title="KTP Buruh"
            icon={<IdCard className="h-4 w-4" />}
            status={makingKtp ? "RUNNING" : ktp?.file ? "DONE" : "NONE"}
            detail={
              ktpError
                ? "Gagal memuat data KTP"
                : ktp && !ktp.hasTandaTerima
                  ? "Buat Tanda Terima dulu, susunan KTP mengikuti daftar buruhnya"
                  : ktp && (
                      <>
                        {[`${ktp.photoCount} KTP sesuai urutan Tanda Terima`, ktp.file && formatDateTime(ktp.file.generatedAt)]
                          .filter(Boolean)
                          .join(" · ")}
                        {ktp.file?.isOutdated && (
                          <span className="block text-amber-600 dark:text-amber-400">
                            Daftar buruh atau foto KTP sudah berubah, buat ulang dokumen ini.
                          </span>
                        )}
                        {ktp.withoutPhoto.length > 0 && (
                          <span className="block text-amber-600 dark:text-amber-400">
                            Belum ada foto KTP: {ktp.withoutPhoto.join(", ")}
                          </span>
                        )}
                        {ktp.unsupportedPhoto.length > 0 && (
                          <span className="block text-amber-600 dark:text-amber-400">
                            Foto WebP tidak didukung, ganti ke JPG/PNG: {ktp.unsupportedPhoto.join(", ")}
                          </span>
                        )}
                      </>
                    )
            }
          >
            {ktp?.file && (
              <>
                <button
                  type="button"
                  onClick={() => ktp.file && setPreview({ url: ktp.file.downloadUrl, title: "KTP Buruh" })}
                  className={actionClass}
                >
                  <Eye className="h-3.5 w-3.5" /> Lihat
                </button>
                <a href={ktp.file.downloadUrl} target="_blank" rel="noreferrer" className={actionClass}>
                  <FileDown className="h-3.5 w-3.5" /> PDF
                </a>
              </>
            )}
            {canGenerate && (
              <GenerateButton
                again={!!ktp?.file}
                disabled={isEditing || makingKtp || !ktp?.photoCount}
                onClick={requestKtp}
              />
            )}
          </PanelRow>

          {reports.map(({ type, title, icon }) => {
            const state = reportsStatus?.reports?.[type];
            const running =
              requesting === type || state?.status === "PENDING" || state?.status === "PROCESSING";
            const status: RowStatus = running
              ? "RUNNING"
              : state?.status === "COMPLETED"
                ? "DONE"
                : state?.status === "FAILED"
                  ? "FAILED"
                  : "NONE";
            const count = state?.totalCount > 0 ? ` ${state.processedCount ?? 0}/${state.totalCount}` : "";
            return (
              <PanelRow
                key={type}
                title={title}
                icon={icon}
                status={status}
                detail={
                  running
                    ? `${STAGE_LABELS[state?.stage ?? ""] ?? "Memproses"}${count} · ${state?.progress ?? 0}%`
                    : status === "DONE"
                      ? state.file?.generatedAt && formatDateTime(state.file.generatedAt)
                      : !hasErpDocuments
                        ? "Membutuhkan minimal satu dokumen ERP"
                        : undefined
                }
                progress={running ? (state?.progress ?? 0) : undefined}
                error={status === "FAILED" ? state?.errorMessage : null}
              >
                {status === "DONE" && state.file?.downloadUrl ? (
                  <a
                    href={state.file.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    download={state.file.fileName}
                    className={actionClass}
                  >
                    <FileDown className="h-3.5 w-3.5" /> Unduh
                  </a>
                ) : (
                  <GenerateButton
                    again={status === "FAILED"}
                    disabled={isEditing || running || !hasErpDocuments}
                    onClick={() => requestReport(type)}
                  />
                )}
              </PanelRow>
            );
          })}
        </ul>
      )}

      {documents.length > 0 && (
        <details className="group border-t border-slate-100 dark:border-slate-800">
          <summary className="px-6 py-3 text-xs font-bold text-slate-500 cursor-pointer list-none flex items-center gap-1.5">
            <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
            Riwayat generate ({documents.length})
          </summary>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
            {documents.map((doc) => (
              <PanelRow
                key={doc.uuid}
                title={doc.title}
                status={docStatus(doc)}
                detail={[
                  `No. ${doc.documentNumber}`,
                  doc.template && `${doc.template.name} v${doc.template.version}`,
                  formatDateTime(doc.generatedAt),
                  doc.generator?.name,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                error={doc.status === "FAILED" ? doc.errorMessage : null}
              >
                {doc.status === "GENERATED" && fileActions(doc)}
              </PanelRow>
            ))}
          </ul>
        </details>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-4xl h-[90vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate">{preview.title}</h3>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Tutup preview"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 bg-slate-50 dark:bg-slate-950">
              <PdfViewer url={preview.url} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function GenerateButton({ again, disabled, onClick }: { again: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {again ? <RefreshCw className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
      {again ? "Buat ulang" : "Generate"}
    </button>
  );
}

const STATUS: Record<RowStatus, { label: string; className: string; icon: React.ReactNode }> = {
  NONE: { label: "Belum dibuat", className: "text-slate-400", icon: <Circle className="h-3.5 w-3.5" /> },
  RUNNING: {
    label: "Diproses",
    className: "text-amber-600 dark:text-amber-400",
    icon: <Loader2 className="h-3.5 w-3.5 animate-spin" />,
  },
  DONE: {
    label: "Selesai",
    className: "text-emerald-700 dark:text-emerald-400",
    icon: <CheckCircle2 className="h-3.5 w-3.5" />,
  },
  FAILED: {
    label: "Gagal",
    className: "text-red-600 dark:text-red-400",
    icon: <AlertCircle className="h-3.5 w-3.5" />,
  },
};

function PanelRow({
  title,
  icon,
  status,
  detail,
  progress,
  error,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  status?: RowStatus;
  detail?: React.ReactNode;
  progress?: number;
  error?: string | null;
  children?: React.ReactNode;
}) {
  return (
    <li className={`px-6 py-3 flex flex-col md:flex-row md:items-center gap-3`}>
      <div className="flex-1 min-w-0 flex items-start gap-3">
        {icon && <span className="text-emerald-600 mt-0.5 shrink-0">{icon}</span>}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 break-words">{title}</span>
            {status && (
              <span className={`inline-flex items-center gap-1 text-[11px] font-bold ${STATUS[status].className}`}>
                {STATUS[status].icon} {STATUS[status].label}
              </span>
            )}
          </div>
          {detail && <div className="text-[11px] text-slate-500 break-words">{detail}</div>}
          {progress !== undefined && (
            <div
              className="h-1.5 max-w-sm bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden"
              role="progressbar"
              aria-label={title}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
            >
              <div className="h-full bg-emerald-500 transition-all" style={{ width: `${progress}%` }} />
            </div>
          )}
          {error && <p className="text-[11px] text-red-600 dark:text-red-400 break-words">{error}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 shrink-0">{children}</div>
    </li>
  );
}
