"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { FlaskConical, Loader2, Play } from "lucide-react";
import {
  FormKualitasFieldsSchema,
  KUALITAS_CHOICES,
  averagePercentId,
  type FormKualitasFields,
  type FormKualitasPrefill,
} from "@bulog-wms/schema";
import {
  generateFormKualitas,
  useTagihanDocumentPrefill,
  useTagihanDocumentTemplates,
} from "@/hooks/useTagihanDocuments";
import {
  TagihanDocumentModalShell,
  modalButton,
} from "@/components/finance/tagihan/documents/TagihanDocumentModalShell";
import { Field, TextField, fieldInputClass } from "@/components/finance/tagihan/documents/formFields";
import { DocumentFormStatus } from "@/components/finance/tagihan/documents/DocumentFormStatus";

interface GenerateFormKualitasModalProps {
  tagihanUuid: string;
  tagihanType: string;
  /** Receiving documents ticked when the form opens */
  initialSelection: string[];
  /** Receiving documents whose form is still being generated */
  processing: string[];
  onClose: () => void;
}

const STEPS = ["Isi Hasil Pemeriksaan"];
const PERCENTAGES = [
  { key: "kadarAir1", label: "Kadar air ulangan 1 (%)" },
  { key: "kadarAir2", label: "Kadar air ulangan 2 (%)" },
  { key: "kadarAir3", label: "Kadar air ulangan 3 (%)" },
  { key: "butirPatah", label: "Butir patah (%)" },
] as const;

export function GenerateFormKualitasModal(props: GenerateFormKualitasModalProps) {
  const { templates, isLoading: templatesLoading } = useTagihanDocumentTemplates(props.tagihanUuid, "FORM_KUALITAS");
  const { prefill, isRefreshing, error } = useTagihanDocumentPrefill(props.tagihanUuid, "FORM_KUALITAS");

  // Mounted once the data is fresh, so a late response never overwrites edits
  if (!templatesLoading && !isRefreshing && prefill?.forms?.length && templates.length > 0) {
    return <FormKualitasForm {...props} templateUuid={templates[0].uuid} initial={prefill.forms} />;
  }
  return (
    <TagihanDocumentModalShell
      title="Generate Form Analisa Kualitas Beras"
      icon={<FlaskConical className="h-4 w-4" />}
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
            : prefill && !prefill.forms?.length
              ? "Tagihan ini belum memiliki dokumen penerimaan beras."
              : "Belum ada template Form Analisa Kualitas Beras yang aktif untuk tipe tagihan ini."
        }
      />
    </TagihanDocumentModalShell>
  );
}

function FormKualitasForm({
  tagihanUuid,
  tagihanType,
  initialSelection,
  processing,
  onClose,
  templateUuid,
  initial,
}: GenerateFormKualitasModalProps & { templateUuid: string; initial: FormKualitasPrefill[] }) {
  const [forms, setForms] = useState(initial);
  const [selected, setSelected] = useState(initialSelection);
  const [submitting, setSubmitting] = useState(false);

  const update = (uuid: string | null, changes: Partial<FormKualitasFields>) =>
    setForms((prev) =>
      prev.map((f) =>
        uuid === null || f.documentReferenceUuid === uuid ? { ...f, fields: { ...f.fields, ...changes } } : f,
      ),
    );
  const toggle = (uuid: string) =>
    setSelected((prev) => (prev.includes(uuid) ? prev.filter((u) => u !== uuid) : [...prev, uuid]));

  const chosen = forms.filter(
    (f) => selected.includes(f.documentReferenceUuid) && !processing.includes(f.documentReferenceUuid),
  );
  const problemOf = (fields: FormKualitasFields) => {
    const checked = FormKualitasFieldsSchema.safeParse(fields);
    return checked.success ? null : checked.error.issues[0].message;
  };
  const invalid = chosen.find((f) => problemOf(f.fields));
  const problem =
    chosen.length === 0
      ? "Pilih minimal satu dokumen penerimaan."
      : invalid && `${invalid.documentNumber}: ${problemOf(invalid.fields)}`;

  const handleGenerate = async () => {
    setSubmitting(true);
    const toastId = toast.loading("Mengantrekan generate Form Kualitas...");
    try {
      const result = await generateFormKualitas(tagihanUuid, {
        templateUuid,
        forms: chosen.map((f) => ({ ...f.fields, documentReferenceUuid: f.documentReferenceUuid })),
      });
      if (result.failed.length > 0) {
        toast.warning(
          `${result.started} form sedang dibuat, ${result.failed.length} gagal: ${result.failed
            .map((f) => f.documentNumber)
            .join(", ")}. ${result.failed[0].message}`,
          { id: toastId },
        );
      } else {
        toast.success(`${result.started} Form Kualitas sedang dibuat.`, { id: toastId });
      }
      onClose();
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Gagal memulai generate form kualitas.", { id: toastId });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <TagihanDocumentModalShell
      title="Generate Form Analisa Kualitas Beras"
      subtitle={`Tagihan ${tagihanType} · satu form per dokumen penerimaan`}
      icon={<FlaskConical className="h-4 w-4" />}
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
          <button type="button" disabled={!!problem || submitting} onClick={handleGenerate} className={modalButton.primary}>
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Generate {chosen.length} form
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <TextField
          label="Gudang/Lokasi (semua form)"
          value={forms[0].fields.lokasi}
          onChange={(lokasi) => update(null, { lokasi })}
        />
        <TextField
          label="Petugas Gudang (semua form)"
          value={forms[0].fields.petugas}
          onChange={(petugas) => update(null, { petugas })}
        />
      </div>
      <p className="text-[11px] text-slate-500">
        Hasil yang dikosongkan dicetak sebagai pilihan kosong, supaya bisa diisi tangan.
      </p>

      <ul className="space-y-3">
        {forms.map(({ documentReferenceUuid: uuid, documentNumber, fields }) => {
          const isProcessing = processing.includes(uuid);
          const isSelected = selected.includes(uuid) && !isProcessing;
          const average = averagePercentId([fields.kadarAir1, fields.kadarAir2, fields.kadarAir3]);
          return (
            <li key={uuid} className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <label className="flex items-start gap-2.5 px-4 py-3 bg-slate-50 dark:bg-slate-800/40 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isSelected}
                  disabled={isProcessing}
                  onChange={() => toggle(uuid)}
                  className="mt-0.5 accent-emerald-600"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-slate-800 dark:text-slate-100 break-words">
                    {documentNumber}
                    {isProcessing && <span className="ml-2 font-semibold text-amber-600">sedang diproses</span>}
                  </span>
                  <span className="block text-[11px] text-slate-500 break-words">{fields.komoditi}</span>
                </span>
              </label>
              {isSelected && (
                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  <TextField
                    label="Nomor form"
                    value={fields.nomor}
                    onChange={(nomor) => update(uuid, { nomor })}
                    placeholder="Kosong = titik-titik"
                    className="sm:col-span-2"
                  />
                  <TextField
                    label="Tanggal"
                    type="date"
                    value={fields.tanggal}
                    onChange={(tanggal) => update(uuid, { tanggal })}
                  />
                  <TextField label="Netto kemasan" value={fields.netto} onChange={(netto) => update(uuid, { netto })} />
                  <TextField
                    label="Jenis komoditi"
                    value={fields.komoditi}
                    onChange={(komoditi) => update(uuid, { komoditi })}
                    className="sm:col-span-2 md:col-span-4"
                  />
                  {KUALITAS_CHOICES.map((c) => (
                    <Field key={c.key} label={c.label}>
                      <select
                        value={fields[c.key]}
                        onChange={(e) => update(uuid, { [c.key]: e.target.value } as Partial<FormKualitasFields>)}
                        className={fieldInputClass}
                      >
                        <option value="">Belum diisi</option>
                        {c.options.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    </Field>
                  ))}
                  {PERCENTAGES.map((p) => (
                    <TextField
                      key={p.key}
                      label={p.label}
                      inputMode="decimal"
                      value={fields[p.key]}
                      onChange={(v) => update(uuid, { [p.key]: v } as Partial<FormKualitasFields>)}
                      hint={p.key === "kadarAir3" && average ? `Rerata ${average} %` : undefined}
                    />
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </TagihanDocumentModalShell>
  );
}
