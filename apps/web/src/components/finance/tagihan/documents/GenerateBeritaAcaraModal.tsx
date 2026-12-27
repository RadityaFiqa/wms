"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { ClipboardCheck, Loader2, Play, Plus, Trash2 } from "lucide-react";
import {
  BeritaAcaraFieldsSchema,
  type BeritaAcaraFields,
  type BeritaAcaraRow,
} from "@bulog-wms/schema";
import {
  generateBeritaAcara,
  useTagihanDocumentPrefill,
  useTagihanDocumentTemplates,
} from "@/hooks/useTagihanDocuments";
import {
  TagihanDocumentModalShell,
  modalButton,
} from "@/components/finance/tagihan/documents/TagihanDocumentModalShell";
import { TextField } from "@/components/finance/tagihan/documents/formFields";
import { DocumentFormStatus } from "@/components/finance/tagihan/documents/DocumentFormStatus";

interface GenerateBeritaAcaraModalProps {
  tagihanUuid: string;
  tagihanType: string;
  isProcessing: boolean;
  onClose: () => void;
}

const STEPS = ["Isi Data"];
const COLUMNS: Array<{ key: keyof BeritaAcaraRow; label: string; numeric?: boolean }> = [
  { key: "gudang", label: "Gudang" },
  { key: "jenis", label: "Jenis" },
  { key: "jumlahSebelum", label: "Lembar sebelum", numeric: true },
  { key: "kemasanSebelum", label: "@ Kg sebelum", numeric: true },
  { key: "kuantumSebelum", label: "Kuantum sebelum (Kg)", numeric: true },
  { key: "jumlahSetelah", label: "Lembar setelah", numeric: true },
  { key: "kemasanSetelah", label: "@ Kg setelah", numeric: true },
  { key: "kuantumSetelah", label: "Kuantum setelah (Kg)", numeric: true },
];

export function GenerateBeritaAcaraModal(props: GenerateBeritaAcaraModalProps) {
  const { templates, isLoading: templatesLoading } = useTagihanDocumentTemplates(props.tagihanUuid, "BERITA_ACARA_RAMPUNG");
  const { prefill, isRefreshing, error } = useTagihanDocumentPrefill(props.tagihanUuid, "BERITA_ACARA_RAMPUNG");

  // Mounted once the data is fresh, so a late response never overwrites edits
  if (!templatesLoading && !isRefreshing && prefill?.beritaAcara && templates.length > 0) {
    return <BeritaAcaraForm {...props} templateUuid={templates[0].uuid} initial={prefill.beritaAcara} />;
  }
  return (
    <TagihanDocumentModalShell
      title="Generate Berita Acara Rampung"
      icon={<ClipboardCheck className="h-4 w-4" />}
      steps={STEPS}
      currentStep={0}
      onClose={props.onClose}
      footer={
        <button type="button" onClick={props.onClose} className={modalButton.secondary}>
          Tutup
        </button>
      }
    >
      <DocumentFormStatus
        loading={templatesLoading || isRefreshing}
        message={
          error
            ? "Gagal memuat data tagihan. Tutup lalu coba lagi."
            : "Belum ada template Berita Acara Rampung yang aktif untuk tipe tagihan ini."
        }
      />
    </TagihanDocumentModalShell>
  );
}

function BeritaAcaraForm({
  tagihanUuid,
  tagihanType,
  isProcessing,
  onClose,
  templateUuid,
  initial,
}: GenerateBeritaAcaraModalProps & { templateUuid: string; initial: BeritaAcaraFields }) {
  const [fields, setFields] = useState(initial);
  const [submitting, setSubmitting] = useState(false);

  const set = <K extends keyof BeritaAcaraFields>(key: K, value: BeritaAcaraFields[K]) =>
    setFields((prev) => ({ ...prev, [key]: value }));
  const setCell = (index: number, key: keyof BeritaAcaraRow, value: string) =>
    set("rincian", fields.rincian.map((r, i) => (i === index ? { ...r, [key]: value } : r)));
  const addRow = () =>
    set("rincian", [
      ...fields.rincian,
      {
        ...(Object.fromEntries(COLUMNS.map((c) => [c.key, ""])) as unknown as BeritaAcaraRow),
        gudang: fields.rincian[0]?.gudang ?? "",
      },
    ]);

  const checked = BeritaAcaraFieldsSchema.safeParse(fields);
  const problem = checked.success ? null : checked.error.issues[0].message;

  const handleGenerate = async () => {
    if (!checked.success) return;
    setSubmitting(true);
    const toastId = toast.loading("Mengantrekan generate Berita Acara...");
    try {
      await generateBeritaAcara(tagihanUuid, { ...checked.data, templateUuid });
      toast.success("Berita Acara sedang dibuat. Pantau progresnya di Dokumen & Laporan.", { id: toastId });
      onClose();
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Gagal memulai generate berita acara.", { id: toastId });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <TagihanDocumentModalShell
      title="Generate Berita Acara Rampung"
      subtitle={`Tagihan ${tagihanType}`}
      icon={<ClipboardCheck className="h-4 w-4" />}
      steps={STEPS}
      currentStep={0}
      onClose={onClose}
      wide
      footer={
        <>
          {problem && <p className="mr-auto text-xs font-medium text-amber-600 dark:text-amber-400">{problem}</p>}
          <button type="button" onClick={onClose} className={modalButton.secondary}>
            Batal
          </button>
          <button
            type="button"
            disabled={!!problem || submitting || isProcessing}
            title={isProcessing ? "Masih ada Berita Acara yang sedang diproses" : undefined}
            onClick={handleGenerate}
            className={modalButton.primary}
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Generate DOCX &amp; PDF
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <TextField
          label="Nomor Berita Acara"
          value={fields.nomorBa}
          onChange={(v) => set("nomorBa", v)}
          placeholder="BA-009/16001.022/08/2026"
        />
        <TextField label="Tanggal Rampung" type="date" value={fields.tanggal} onChange={(v) => set("tanggal", v)} />
        <TextField label="Nomor MO" value={fields.nomorMo} onChange={(v) => set("nomorMo", v)} />
        <TextField label="Komoditas (kalimat penutup)" value={fields.komoditas} onChange={(v) => set("komoditas", v)} />
      </div>

      <div className="space-y-2">
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500">
              <tr>
                {COLUMNS.map((c) => (
                  <th key={c.key} className={`px-2 py-2 ${c.numeric ? "text-right min-w-24" : "text-left min-w-40"}`}>
                    {c.label}
                  </th>
                ))}
                <th aria-label="Hapus baris" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {fields.rincian.map((row, i) => (
                <tr key={i}>
                  {COLUMNS.map((c) => (
                    <td key={c.key} className="px-2 py-1.5">
                      <input
                        type="text"
                        inputMode={c.numeric ? "decimal" : undefined}
                        aria-label={`${c.label} baris ${i + 1}`}
                        value={row[c.key]}
                        onChange={(e) => setCell(i, c.key, e.target.value)}
                        className={`w-full px-2 py-1 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 ${
                          c.numeric ? "text-right" : ""
                        }`}
                      />
                    </td>
                  ))}
                  <td className="px-2">
                    <button
                      type="button"
                      disabled={fields.rincian.length === 1}
                      onClick={() => set("rincian", fields.rincian.filter((_, idx) => idx !== i))}
                      aria-label={`Hapus baris ${i + 1}`}
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button
          type="button"
          onClick={addRow}
          className="text-xs font-bold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" /> Tambah baris
        </button>
        <p className="text-[11px] text-slate-500">Perubahan di sini hanya untuk dokumen, data tagihan tidak berubah.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <TextField label="Kota" value={fields.kota} onChange={(v) => set("kota", v)} />
        <TextField
          label="Tanggal Tanda Tangan"
          value={fields.tanggalTtd}
          onChange={(v) => set("tanggalTtd", v)}
          hint="Tanpa angka tanggal, dokumen menyisakan ruang untuk ditulis tangan."
        />
        <TextField label="Kanwil" value={fields.kanwil} onChange={(v) => set("kanwil", v)} />
        <TextField label="Nama Pemimpin Wilayah" value={fields.pemimpin} onChange={(v) => set("pemimpin", v)} />
      </div>
    </TagihanDocumentModalShell>
  );
}
