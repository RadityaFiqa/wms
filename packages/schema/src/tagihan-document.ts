import { z } from "zod";
import type { TagihanType } from "./index";

// Tagihan Document Generation (Surat Permohonan / Tanda Terima)

export const TagihanDocumentPurposeEnum = z.enum([
  "SURAT_PERMOHONAN",
  "TANDA_TERIMA",
  "BERITA_ACARA_RAMPUNG",
  "FORM_KUALITAS",
]);
export type TagihanDocumentPurpose = z.infer<typeof TagihanDocumentPurposeEnum>;

export const TAGIHAN_PURPOSE_LABELS: Record<TagihanDocumentPurpose, string> = {
  SURAT_PERMOHONAN: "Surat Permohonan Biaya",
  TANDA_TERIMA: "Tanda Terima Upah Buruh",
  BERITA_ACARA_RAMPUNG: "Berita Acara Rampung",
  FORM_KUALITAS: "Form Analisa Kualitas Beras",
};

// Local copy avoids a runtime circular import with index.ts; the check below
// fails compilation if it drifts from TagihanTypeEnum.
const TAGIHAN_TYPES = ["LOADING", "UNLOADING", "REBAGGING", "REPROSES", "OVERSTAPEL"] as const;
type MissingTagihanTypes = Exclude<TagihanType, (typeof TAGIHAN_TYPES)[number]>;
const _tagihanTypesInSync: [MissingTagihanTypes] extends [never]
  ? (typeof TAGIHAN_TYPES)[number] extends TagihanType
    ? true
    : false
  : false = true;
void _tagihanTypesInSync;

/**
 * Rebagging and Reproses pair OUT (input) with IN (result) documents, so they
 * support excluding items, splitting costs and editing the printed quantity.
 */
export function isReprocessTagihanType(type?: string | null): boolean {
  return type === "REBAGGING" || type === "REPROSES";
}

/** Whole rupiah, so the parts always add up to the Tagihan total */
export function costComponentSubtotal(quantity: number, costPerUnit: number): number {
  return toRupiahInteger((Number(quantity) || 0) * (Number(costPerUnit) || 0));
}

// Multipart forms send "" for an unselected option; treat it as "not set"
const emptyToNull = (v: unknown) => (v === "" ? null : v);

/**
 * Tagihan usage fields for DocumentTemplate create/update.
 * tagihanType null means the template applies to every Tagihan type.
 */
export const TagihanTemplateUsageSchema = z.object({
  tagihanPurpose: z.preprocess(emptyToNull, TagihanDocumentPurposeEnum.nullable()).optional(),
  tagihanType: z.preprocess(emptyToNull, z.enum(TAGIHAN_TYPES).nullable()).optional(),
});
export type TagihanTemplateUsageInput = z.infer<typeof TagihanTemplateUsageSchema>;

// ---------------------------------------------------------------------------
// Formatting helpers (shared so the modal preview matches the generated file)
// ---------------------------------------------------------------------------

const BULAN = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

/** Whole rupiah; Tagihan amounts are stored as Float. */
export function toRupiahInteger(value: number): number {
  return Math.round(Number(value) || 0);
}

/** 2268000 -> "2.268.000" */
export function formatNumberId(value: number, maximumFractionDigits = 0): string {
  return new Intl.NumberFormat("id-ID", { maximumFractionDigits }).format(Number(value) || 0);
}

/**
 * Parse an Indonesian number ("49.500,5" -> 49500.5). Returns null for anything
 * ambiguous, such as a dot that is not a thousands separator ("49500.5").
 */
export function parseNumberId(value: unknown): number | null {
  const text = String(value === null || value === undefined ? "" : value).trim();
  if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(text)) return null;
  return Number(text.replace(/\./g, "").replace(",", "."));
}

/** 2268000 -> "Rp 2.268.000" */
export function formatRupiah(value: number): string {
  return `Rp ${formatNumberId(toRupiahInteger(value))}`;
}

const SATUAN = [
  "",
  "satu",
  "dua",
  "tiga",
  "empat",
  "lima",
  "enam",
  "tujuh",
  "delapan",
  "sembilan",
  "sepuluh",
  "sebelas",
];

function terbilangBelowThousand(n: number): string {
  if (n < 12) return SATUAN[n];
  if (n < 20) return `${SATUAN[n - 10]} belas`;
  if (n < 100) {
    const rest = n % 10;
    return `${SATUAN[Math.floor(n / 10)]} puluh${rest ? ` ${SATUAN[rest]}` : ""}`;
  }
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const head = hundreds === 1 ? "seratus" : `${SATUAN[hundreds]} ratus`;
  return rest ? `${head} ${terbilangBelowThousand(rest)}` : head;
}

const SKALA: Array<[number, string]> = [
  [1_000_000_000_000, "triliun"],
  [1_000_000_000, "miliar"],
  [1_000_000, "juta"],
  [1_000, "ribu"],
];

/**
 * Indonesian number words for the integer part, e.g. 2268000 ->
 * "dua juta dua ratus enam puluh delapan ribu".
 */
export function terbilang(value: number): string {
  let n = Math.floor(Math.abs(Number(value) || 0));
  if (n === 0) return "nol";

  const parts: string[] = [];
  for (const [size, name] of SKALA) {
    if (n >= size) {
      const count = Math.floor(n / size);
      n %= size;
      // "seribu", not "satu ribu"; larger scales keep "satu juta"
      parts.push(size === 1_000 && count === 1 ? "seribu" : `${terbilang(count)} ${name}`);
    }
  }
  if (n > 0) parts.push(terbilangBelowThousand(n));

  const words = parts.join(" ");
  return value < 0 ? `minus ${words}` : words;
}

/** "Dua Juta Dua Ratus Enam Puluh Delapan Ribu Rupiah" */
export function terbilangRupiah(value: number): string {
  const words = `${terbilang(toRupiahInteger(value))} rupiah`;
  return words.replace(/\b\w/g, (c) => c.toUpperCase());
}

// The schema package compiles against the ES5 lib, so stick to ES5-typed APIs
const toDate = (value: Date | string): Date =>
  value instanceof Date ? value : new Date(value);

function datePartsIn(date: Date, timeZone?: string) {
  // en-US numeric renders as "M/D/YYYY"
  const [month, day, year] = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  })
    .format(date)
    .split("/")
    .map(Number);
  return { day, month, year };
}

/** "12 Oktober 2026" in the given IANA time zone (defaults to runtime zone). */
export function formatTanggalId(date: Date | string, timeZone?: string): string {
  const { day, month, year } = datePartsIn(toDate(date), timeZone);
  return `${day} ${BULAN[month - 1]} ${year}`;
}

/** "Oktober 2026" */
export function formatBulanTahunId(date: Date | string, timeZone?: string): string {
  const { month, year } = datePartsIn(toDate(date), timeZone);
  return `${BULAN[month - 1]} ${year}`;
}

/**
 * Periode label from a date range:
 * same month -> "Oktober 2026"; same year -> "Agustus - Oktober 2026";
 * otherwise "Desember 2025 - Januari 2026".
 */
export function formatPeriodeId(
  start: Date | string,
  end: Date | string,
  timeZone?: string,
): string {
  const a = datePartsIn(toDate(start), timeZone);
  const b = datePartsIn(toDate(end), timeZone);
  if (a.year === b.year && a.month === b.month) return `${BULAN[a.month - 1]} ${a.year}`;
  if (a.year === b.year) return `${BULAN[a.month - 1]} - ${BULAN[b.month - 1]} ${b.year}`;
  return `${BULAN[a.month - 1]} ${a.year} - ${BULAN[b.month - 1]} ${b.year}`;
}

/**
 * Suggest the next surat number by incrementing the first number group
 * (the running sequence in formats like "045/BLG/KC.BJM/X/2026"), keeping
 * zero padding. Returns "" when there is nothing to increment.
 */
export function suggestNextNomorSurat(last?: string | null): string {
  if (!last) return "";
  const match = last.match(/\d+/);
  if (!match || match.index === undefined) return "";
  let next = String(Number(match[0]) + 1);
  while (next.length < match[0].length) next = `0${next}`;
  return last.slice(0, match.index) + next + last.slice(match.index + match[0].length);
}

/**
 * Running sequence, month and year of an SDI number,
 * e.g. "SDI- 28/16200/11/2026" -> { seq: 28, month: 11, year: 2026 }
 */
export function parseSdiNomorSurat(
  value?: string | null,
): { seq: number; month: number | null; year: number | null } | null {
  if (!value || !/^\s*SDI\b/i.test(value)) return null;
  const seq = value.match(/\d+/);
  if (!seq) return null;
  const period = value.match(/\/\s*(\d{1,2})\s*\/\s*(\d{4})\s*$/);
  return {
    seq: Number(seq[0]),
    month: period ? Number(period[1]) : null,
    year: period ? Number(period[2]) : null,
  };
}

/**
 * Suggested SDI number for the given month. The running sequence restarts
 * every month: highest sequence already used in that month + 1, otherwise 1,
 * formatted like the most recent SDI number.
 */
export function suggestSdiNomorSurat(recentNumbers: string[], month: number, year: number): string {
  let best: { number: string; seq: number } | null = null;
  let latest: string | null = null;
  for (const number of recentNumbers) {
    const parsed = parseSdiNomorSurat(number);
    if (!parsed) continue;
    if (latest === null) latest = number;
    if (parsed.month === month && parsed.year === year && (!best || parsed.seq > best.seq)) {
      best = { number, seq: parsed.seq };
    }
  }
  if (best) return nextSdiNomorSurat(best.number, month, year);
  if (!latest) return "";
  // New month: zero the sequence (keeping its width) so the next one is 1
  const zeroed = latest.replace(/\d+/, (digits) => digits.replace(/\d/g, "0"));
  return nextSdiNomorSurat(zeroed, month, year);
}

/**
 * Next SDI number after `last`: running sequence + 1 and the trailing
 * "/MM/YYYY" moved to the given month, keeping the original spacing and
 * zero padding ("SDI-28/16200/11/2026" -> "SDI-29/16200/12/2026").
 */
export function nextSdiNomorSurat(last: string | null | undefined, month: number, year: number): string {
  const next = suggestNextNomorSurat(last);
  if (!next) return "";
  return next.replace(
    /(\/\s*)(\d{1,2})(\s*\/\s*)(\d{4})(\s*)$/,
    (_m, a: string, mm: string, b: string, _yyyy: string, c: string) =>
      `${a}${mm.length === 2 && month < 10 ? `0${month}` : String(month)}${b}${year}${c}`,
  );
}

// ---------------------------------------------------------------------------
// Tanda Terima payment allocation
// ---------------------------------------------------------------------------

function hasDuplicates(values: string[]): boolean {
  return values.some((v, i) => values.indexOf(v) !== i);
}

export interface WorkerAllocation {
  id: string;
  amount: number;
}

/**
 * Split the total evenly, rounding each share down to the nearest Rp100;
 * the remainder recipient (default: first worker) takes the leftover so the
 * sum always equals the total.
 */
export function allocateWorkerPayments(
  totalPayment: number,
  workerIds: string[],
  remainderId?: string | null,
): WorkerAllocation[] {
  if (workerIds.length === 0) return [];
  if (hasDuplicates(workerIds)) {
    throw new Error("Daftar buruh mengandung duplikat.");
  }

  const total = toRupiahInteger(totalPayment);
  if (total < 0) throw new Error("Total pembayaran tidak boleh negatif.");

  const recipient = remainderId ?? workerIds[0];
  if (workerIds.indexOf(recipient) === -1) {
    throw new Error("Penerima sisa pembayaran harus termasuk buruh yang dipilih.");
  }

  const basePayment = Math.floor(total / workerIds.length / 100) * 100;
  const remainder = total - basePayment * workerIds.length;

  return workerIds.map((id) => ({
    id,
    amount: id === recipient ? basePayment + remainder : basePayment,
  }));
}

/** Difference between the allocated sum and the expected total (0 = valid). */
export function allocationDifference(
  totalPayment: number,
  allocations: Array<{ amount: number }>,
): number {
  const sum = allocations.reduce((acc, a) => acc + (Number(a.amount) || 0), 0);
  return sum - toRupiahInteger(totalPayment);
}

// ---------------------------------------------------------------------------
// Template tag contracts
// ---------------------------------------------------------------------------

export interface TagihanTemplateTagContract {
  /** Upload is rejected when any of these keys is missing */
  required: string[];
  /** Keys the system can autofill; unused ones are reported as a warning */
  standard: string[];
}

export const TAGIHAN_TEMPLATE_TAGS: Record<TagihanDocumentPurpose, TagihanTemplateTagContract> = {
  SURAT_PERMOHONAN: {
    required: [],
    standard: [
      "nomor_surat",
      "nomor_sdi",
      "nomor_mo",
      "tanggal_surat",
      "periode",
      "komoditas",
      "kuantum",
      "satuan",
      "biaya",
      "jumlah",
      "total",
      "terbilang",
      "rincian",
      "rincian.komoditas",
      "rincian.kuantum",
      "rincian.satuan",
      "rincian.biaya",
      "rincian.jumlah",
    ],
  },
  TANDA_TERIMA: {
    required: ["buruh", "buruh.nama", "buruh.diterima", "total_upah", "tanggal"],
    standard: [
      "judul",
      "nama_gudang",
      "kanwil",
      "tanggal",
      "tonase",
      "upah_per_kg",
      "total_upah",
      "jumlah_buruh",
      "buruh",
      "buruh.no",
      "buruh.nama",
      "buruh.penyaluran",
      "buruh.diterima",
      "buruh.ganjil",
      "total_penyaluran",
      "total_diterima",
      "kota",
      "tanggal_ttd",
      "kepala_gudang",
      "mandor",
    ],
  },
  BERITA_ACARA_RAMPUNG: {
    required: ["nomor_ba", "nomor_mo", "rincian", "rincian.jenis"],
    standard: [
      "judul",
      "nomor_ba",
      "kegiatan",
      "hari",
      "tanggal_kata",
      "bulan",
      "tahun_kata",
      "tanggal_angka",
      "nomor_mo",
      "kemasan_sebelum",
      "kemasan_setelah",
      "komoditas",
      "rincian",
      "rincian.no",
      "rincian.gudang",
      "rincian.jenis",
      "rincian.jumlah_sebelum",
      "rincian.kuantum_sebelum",
      "rincian.jumlah_setelah",
      "rincian.kuantum_setelah",
      "kanwil",
      "pemimpin",
      "kota",
      "tanggal_ttd",
    ],
  },
  FORM_KUALITAS: {
    required: ["tanggal", "komoditi", "kadar_air_1", "kadar_air_2", "kadar_air_3", "butir_patah"],
    standard: [
      "nomor",
      "tahun",
      "tanggal",
      "lokasi",
      "komoditi",
      "netto",
      "kemasan_jahitan",
      "hama",
      "bau",
      "bahan_kimia",
      "dedak",
      "kadar_air_1",
      "kadar_air_2",
      "kadar_air_3",
      "kadar_air_rerata",
      "butir_patah",
      "petugas",
    ],
  },
};

/**
 * Tag names used by existing templates, mapped to standard keys (lowercase,
 * top-level only). Matching is case-insensitive before aliases apply.
 */
export const TAGIHAN_TEMPLATE_KEY_ALIASES: Record<TagihanDocumentPurpose, Record<string, string>> = {
  SURAT_PERMOHONAN: {
    sdip: "nomor_sdi",
    mo: "nomor_mo",
    tanggal: "tanggal_surat",
    nominal: "total",
  },
  TANDA_TERIMA: {},
  BERITA_ACARA_RAMPUNG: {},
  FORM_KUALITAS: {},
};

const contains = (list: string[], key: string) => list.indexOf(key) !== -1;

/**
 * Standard key for a template tag ("TANGGAL" -> "tanggal_surat",
 * "RINCIAN.KOMODITAS" -> "rincian.komoditas"), or null when it is custom.
 */
export function canonicalTagihanKey(purpose: TagihanDocumentPurpose, key: string): string | null {
  const contract = TAGIHAN_TEMPLATE_TAGS[purpose];
  const known = contract.required.concat(contract.standard);
  const lower = key.toLowerCase();
  if (contains(known, lower)) return lower;
  const alias = TAGIHAN_TEMPLATE_KEY_ALIASES[purpose][lower];
  return alias && contains(known, alias) ? alias : null;
}

export interface TemplateTagCheckResult {
  isValid: boolean;
  missingRequired: string[];
  unusedStandard: string[];
  /** Template keys outside the contract; shown as manual fields in the modal */
  customKeys: string[];
}

/** Check extracted placeholder keys (loop children are dotted, e.g. "buruh.nama"). */
export function checkTagihanTemplateTags(
  purpose: TagihanDocumentPurpose,
  templateKeys: string[],
): TemplateTagCheckResult {
  const contract = TAGIHAN_TEMPLATE_TAGS[purpose];
  const canonical = templateKeys
    .map((k) => canonicalTagihanKey(purpose, k))
    .filter((k): k is string => k !== null);
  // Keys nested in a known loop (e.g. "buruh.ganjil.no") are filled per row,
  // never entered manually, so they count as known
  const isKnown = (key: string) => {
    const parts = key.split(".");
    for (let i = parts.length; i > 0; i--) {
      if (canonicalTagihanKey(purpose, parts.slice(0, i).join(".")) !== null) return true;
    }
    return false;
  };

  const missingRequired = contract.required.filter((k) => !contains(canonical, k));
  return {
    isValid: missingRequired.length === 0,
    missingRequired,
    unusedStandard: contract.standard.filter(
      (k) => !contains(canonical, k) && !contains(contract.required, k),
    ),
    customKeys: templateKeys.filter((k) => !isKnown(k)),
  };
}

/**
 * Copy standard values onto the template's own tag names (docxtemplater tags
 * are case-sensitive), including field names inside loop rows.
 */
export function expandToTemplateKeys(
  purpose: TagihanDocumentPurpose,
  values: Record<string, any>,
  templateKeys: string[],
): Record<string, any> {
  const out: Record<string, any> = { ...values };
  for (const key of templateKeys) {
    if (key.indexOf(".") !== -1) continue;
    const canonical = canonicalTagihanKey(purpose, key);
    if (!canonical || values[canonical] === undefined) continue;

    const value = values[canonical];
    if (Array.isArray(value)) {
      // Every segment used below this loop, e.g. "BURUH.GANJIL.NO" -> GANJIL, NO
      const segments: string[] = [];
      for (const child of templateKeys) {
        if (child.indexOf(`${key}.`) !== 0) continue;
        child
          .slice(key.length + 1)
          .split(".")
          .forEach((s) => {
            if (!contains(segments, s)) segments.push(s);
          });
      }
      out[key] = value.map((row) => {
        if (!row || typeof row !== "object") return row;
        const mapped: Record<string, any> = { ...row };
        segments.forEach((s) => {
          const lower = s.toLowerCase();
          if (s !== lower && row[lower] !== undefined) mapped[s] = row[lower];
        });
        return mapped;
      });
    } else {
      out[key] = value;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Request schemas
// ---------------------------------------------------------------------------

export const TagihanDocumentQuerySchema = z.object({
  purpose: TagihanDocumentPurposeEnum,
  // Narrows the nomor surat suggestion to the chosen template
  templateUuid: z.string().uuid().optional(),
});
export type TagihanDocumentQueryInput = z.infer<typeof TagihanDocumentQuerySchema>;

export const TagihanDocumentHistoryQuerySchema = z.object({
  purpose: TagihanDocumentPurposeEnum.optional(),
});
export type TagihanDocumentHistoryQueryInput = z.infer<typeof TagihanDocumentHistoryQuerySchema>;

/** Standard keys the user may edit; every other standard key is derived from the Tagihan */
export const TAGIHAN_EDITABLE_KEYS: Record<TagihanDocumentPurpose, string[]> = {
  // nomor_mo is prefilled from the ERP documents but stays editable in case refFax is empty
  SURAT_PERMOHONAN: ["nomor_surat", "nomor_mo", "tanggal_surat", "periode", "komoditas"],
  TANDA_TERIMA: ["judul", "nama_gudang", "kanwil", "tanggal", "kota", "tanggal_ttd", "kepala_gudang"],
  // These two have their own typed forms instead of free key/value edits
  BERITA_ACARA_RAMPUNG: [],
  FORM_KUALITAS: [],
};

/** Documents that print the billed quantity and its rate */
export type QuantityPurpose = "SURAT_PERMOHONAN" | "TANDA_TERIMA";

/** Printed quantity key; editable for Rebagging/Reproses only */
export const TAGIHAN_QUANTITY_KEY: Record<QuantityPurpose, string> = {
  SURAT_PERMOHONAN: "kuantum",
  TANDA_TERIMA: "tonase",
};

/** Rate key recomputed from the unchanged amount when the quantity is edited */
export const TAGIHAN_RATE_KEY: Record<QuantityPurpose, string> = {
  SURAT_PERMOHONAN: "biaya",
  TANDA_TERIMA: "upah_per_kg",
};

export function editableTagihanKeys(purpose: QuantityPurpose, type?: string | null): string[] {
  const keys = TAGIHAN_EDITABLE_KEYS[purpose];
  return isReprocessTagihanType(type) ? keys.concat(TAGIHAN_QUANTITY_KEY[purpose]) : keys;
}

/** Formatted rate for an edited quantity, or null when the quantity is invalid */
export function rateForQuantity(amount: number, quantity: unknown): string | null {
  const parsed = parseNumberId(quantity);
  return parsed !== null && parsed > 0 ? formatNumberId(amount / parsed, 2) : null;
}

// ---------------------------------------------------------------------------
// Response types
// ---------------------------------------------------------------------------

export interface TagihanDocumentTemplateOption {
  uuid: string;
  code: string;
  name: string;
  description: string | null;
  version: number;
  tagihanType: string | null;
  isWarehouseSpecific: boolean;
  placeholderSchema: Array<{ key: string; label: string; type: string; required: boolean }>;
  /** Template keys outside the contract, filled manually in the modal */
  customKeys: string[];
}

export interface TagihanDocumentWorker {
  uuid: string;
  name: string;
  isMandor: boolean;
}

export interface TagihanDocumentPrefill {
  purpose: TagihanDocumentPurpose;
  values: Record<string, any>;
  editableKeys: string[];
  /** Tanda Terima only */
  totalPayment?: number;
  workers?: TagihanDocumentWorker[];
  defaultRemainderBuruhUuid?: string | null;
  /** Cost components, one Tanda Terima column each; empty when the Tagihan is not split */
  components?: TagihanDocumentComponent[];
  /** Berita Acara Rampung only */
  beritaAcara?: BeritaAcaraFields;
  /** Form Kualitas only: one entry per receiving document */
  forms?: FormKualitasPrefill[];
}

export interface TagihanDocumentComponent {
  uuid: string;
  name: string;
  /** Formatted for display, e.g. "50.000" */
  kuantum: string;
  upahPerKg: string;
  amount: number;
}

export type TagihanGenerationStatus = "PROCESSING" | "GENERATED" | "FAILED";

export interface TagihanGeneratedDocumentItem {
  uuid: string;
  purpose: TagihanDocumentPurpose;
  title: string;
  documentNumber: string;
  status: TagihanGenerationStatus;
  progress: number;
  stage: string | null;
  errorMessage: string | null;
  generatedAt: string;
  template: { name: string; version: number } | null;
  generator: { name: string } | null;
  files: Array<{ uuid: string; fileName: string; mimeType: string }>;
  /** Receiving document of a Form Kualitas */
  documentReferenceUuid: string | null;
}

export const GenerateSuratPermohonanSchema = z.object({
  templateUuid: z.string().uuid("Template wajib dipilih"),
  values: z
    .record(z.any())
    // Template tags may be upper-case (e.g. NOMOR_SURAT)
    .refine(
      (v) =>
        Object.keys(v).some(
          (k) => k.toLowerCase() === "nomor_surat" && typeof v[k] === "string" && v[k].trim().length > 0,
        ),
      { message: "Nomor surat wajib diisi", path: ["nomor_surat"] },
    ),
  // Printed quantity per rincian row, in row order (Rebagging/Reproses only)
  rincianKuantum: z.array(z.string()).optional(),
});
export type GenerateSuratPermohonanInput = z.infer<typeof GenerateSuratPermohonanSchema>;

export const TandaTerimaRecipientSchema = z.object({
  buruhUuid: z.string().uuid(),
  amount: z.number().int("Nominal harus bilangan bulat").nonnegative("Nominal tidak boleh negatif"),
  // Share of each cost component, in componentUuids order; adds up to amount
  componentAmounts: z.array(z.number().int().nonnegative()).optional(),
});
export type TandaTerimaRecipientInput = z.infer<typeof TandaTerimaRecipientSchema>;

export const GenerateTandaTerimaSchema = z
  .object({
    templateUuid: z.string().uuid().optional(),
    // Columns of a Tagihan split into cost components
    componentUuids: z.array(z.string().uuid()).optional(),
    // Printed quantity per component, in the same order
    componentKuantum: z.array(z.string()).optional(),
    recipients: z.array(TandaTerimaRecipientSchema).min(1, "Pilih minimal 1 buruh"),
    remainderBuruhUuid: z.string().uuid(),
    values: z.record(z.any()).optional().default({}),
  })
  .superRefine((data, ctx) => {
    const ids = data.recipients.map((r) => r.buruhUuid);
    if (hasDuplicates(ids)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["recipients"], message: "Buruh tidak boleh dipilih dua kali" });
    }
    if (ids.indexOf(data.remainderBuruhUuid) === -1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["remainderBuruhUuid"],
        message: "Penerima sisa pembayaran harus termasuk buruh yang dipilih",
      });
    }
  });
export type GenerateTandaTerimaInput = z.infer<typeof GenerateTandaTerimaSchema>;

// ---------------------------------------------------------------------------
// Dates and percentages typed into the reprocess forms
// ---------------------------------------------------------------------------

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

const titleWords = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));

/** Calendar date of an instant in the given zone, as "YYYY-MM-DD" for date inputs */
export function toIsoDateIn(date: Date | string, timeZone?: string): string {
  const { day, month, year } = datePartsIn(toDate(date), timeZone);
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseIsoDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  // Rejects dates that roll over, such as 31 February
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? { day, month, year, weekday: date.getUTCDay() }
    : null;
}

/** "2026-08-21" -> Jumat / Dua Puluh Satu / Agustus / Dua Ribu Dua Puluh Enam / 21-08-2026 */
export function spellIsoDate(value: string) {
  const d = parseIsoDate(value);
  if (!d) throw new Error("Tanggal tidak valid.");
  return {
    hari: HARI[d.weekday],
    tanggal: titleWords(terbilang(d.day)),
    bulan: BULAN[d.month - 1],
    tahun: titleWords(terbilang(d.year)),
    angka: `${pad2(d.day)}-${pad2(d.month)}-${d.year}`,
    lengkap: `${d.day} ${BULAN[d.month - 1]} ${d.year}`,
    tahunAngka: String(d.year),
  };
}

/** Percentage with a comma or dot as decimal separator; null when it is not 0-100 */
export function parsePercentId(value: string): number | null {
  const text = value.trim();
  if (!/^\d{1,3}([.,]\d{1,3})?$/.test(text)) return null;
  const parsed = Number(text.replace(",", "."));
  return parsed <= 100 ? parsed : null;
}

/** Mean of the moisture readings; "" until all of them are filled in */
export function averagePercentId(values: string[]): string {
  const parsed = values.map(parsePercentId);
  if (parsed.length === 0 || parsed.some((v) => v === null)) return "";
  const sum = parsed.reduce((a: number, b) => a + (b as number), 0);
  return formatNumberId(sum / parsed.length, 2);
}

// ---------------------------------------------------------------------------
// Berita Acara Rampung (Rebagging / Reproses)
// ---------------------------------------------------------------------------

const IsoDateSchema = z.string().refine((v) => parseIsoDate(v) !== null, "Tanggal tidak valid");
const shortText = z.string().trim().max(200);
const optionalNumber = z
  .string()
  .trim()
  .refine((v) => v === "" || parseNumberId(v) !== null, "Gunakan format angka Indonesia, misalnya 4.401");

export const BeritaAcaraRowSchema = z.object({
  gudang: shortText,
  jenis: shortText.min(1, "Jenis wajib diisi"),
  jumlahSebelum: optionalNumber,
  /** Pack size in Kg */
  kemasanSebelum: optionalNumber,
  kuantumSebelum: optionalNumber,
  jumlahSetelah: optionalNumber,
  kemasanSetelah: optionalNumber,
  kuantumSetelah: optionalNumber,
});
export type BeritaAcaraRow = z.infer<typeof BeritaAcaraRowSchema>;

export const BeritaAcaraFieldsSchema = z.object({
  nomorBa: shortText.min(1, "Nomor berita acara wajib diisi"),
  tanggal: IsoDateSchema,
  nomorMo: shortText.min(1, "Nomor MO wajib diisi"),
  komoditas: shortText.min(1, "Komoditas wajib diisi"),
  rincian: z.array(BeritaAcaraRowSchema).min(1, "Rincian minimal satu baris").max(50),
  kanwil: shortText,
  pemimpin: shortText,
  kota: shortText,
  /** Without a day, space is left to write it by hand */
  tanggalTtd: shortText,
});
export type BeritaAcaraFields = z.infer<typeof BeritaAcaraFieldsSchema>;

export const GenerateBeritaAcaraSchema = BeritaAcaraFieldsSchema.extend({
  templateUuid: z.string().uuid().optional(),
});
export type GenerateBeritaAcaraInput = z.infer<typeof GenerateBeritaAcaraSchema>;

// ---------------------------------------------------------------------------
// Form Analisa Kualitas Beras, one per receiving document
// ---------------------------------------------------------------------------

/** Inspection answers; left empty they print as a choice to circle by hand */
export const KUALITAS_CHOICES = [
  { key: "kemasanJahitan", tag: "kemasan_jahitan", label: "Kemasan baik dan terjahit sempurna", options: ["Sesuai", "Tidak"], blank: "Sesuai / Tidak" },
  { key: "hama", tag: "hama", label: "Hama/penyakit", options: ["Ya", "Tidak"], blank: "Ya/Tidak" },
  { key: "bau", tag: "bau", label: "Bau busuk/asing", options: ["Ya", "Tidak"], blank: "Ya/Tidak" },
  { key: "bahanKimia", tag: "bahan_kimia", label: "Bahan kimia", options: ["Ada", "Tidak"], blank: "Ada/Tidak" },
  { key: "dedak", tag: "dedak", label: "Dedak/katul", options: ["Ada", "Tidak"], blank: "Ada/Tidak" },
] as const;

const optionalPercent = z
  .string()
  .trim()
  .refine((v) => v === "" || parsePercentId(v) !== null, "Isi persentase 0-100, misalnya 13,5");

export const FormKualitasFieldsSchema = z.object({
  nomor: shortText,
  tanggal: IsoDateSchema,
  lokasi: shortText,
  komoditi: z.string().trim().min(1, "Jenis komoditi wajib diisi").max(500),
  netto: shortText,
  petugas: shortText,
  kemasanJahitan: z.enum(["", "Sesuai", "Tidak"]),
  hama: z.enum(["", "Ya", "Tidak"]),
  bau: z.enum(["", "Ya", "Tidak"]),
  bahanKimia: z.enum(["", "Ada", "Tidak"]),
  dedak: z.enum(["", "Ada", "Tidak"]),
  kadarAir1: optionalPercent,
  kadarAir2: optionalPercent,
  kadarAir3: optionalPercent,
  butirPatah: optionalPercent,
});
export type FormKualitasFields = z.infer<typeof FormKualitasFieldsSchema>;

export interface FormKualitasPrefill {
  documentReferenceUuid: string;
  documentNumber: string;
  fields: FormKualitasFields;
}

export const GenerateFormKualitasSchema = z.object({
  templateUuid: z.string().uuid().optional(),
  forms: z
    .array(FormKualitasFieldsSchema.extend({ documentReferenceUuid: z.string().uuid() }))
    .min(1, "Pilih minimal satu dokumen penerimaan")
    .max(100)
    .refine((forms) => !hasDuplicates(forms.map((f) => f.documentReferenceUuid)), "Dokumen penerimaan tidak boleh ganda"),
});
export type GenerateFormKualitasInput = z.infer<typeof GenerateFormKualitasSchema>;

// ---------------------------------------------------------------------------
// Merging the documents of a Tagihan into one PDF
// ---------------------------------------------------------------------------

export const TagihanMergeOrderSchema = z
  .array(z.object({ key: z.string().min(1).max(100), included: z.boolean() }))
  .max(1000);
export type TagihanMergeOrder = z.infer<typeof TagihanMergeOrderSchema>;

export const MergeTagihanDocumentsSchema = z.object({
  items: TagihanMergeOrderSchema.refine((items) => items.some((i) => i.included), "Pilih minimal satu dokumen"),
});
export type MergeTagihanDocumentsInput = z.infer<typeof MergeTagihanDocumentsSchema>;

export interface TagihanMergeItem {
  /** Stable across regeneration, so a saved order keeps working */
  key: string;
  title: string;
  detail: string | null;
  included: boolean;
}

export interface TagihanMergedFile {
  uuid: string;
  fileName: string;
  generatedAt: string;
  downloadUrl: string;
  /** A source document was made or replaced after this merge */
  isOutdated: boolean;
}

export interface TagihanMergeState {
  items: TagihanMergeItem[];
  /** Item keys in the standard order, to undo manual ordering */
  defaultOrder: string[];
  /** Documents that would be part of the merge but do not exist yet */
  missing: string[];
  /** Attachments that cannot be put in a PDF */
  unsupported: string[];
  merged: TagihanMergedFile | null;
}

// ---------------------------------------------------------------------------
// ID cards of the workers on the Tanda Terima
// ---------------------------------------------------------------------------

export interface TagihanKtpState {
  /** The cards follow the newest finished Tanda Terima */
  hasTandaTerima: boolean;
  photoCount: number;
  /** Names of workers without an ID card photo */
  withoutPhoto: string[];
  /** Names of workers whose photo format cannot be put in a PDF */
  unsupportedPhoto: string[];
  /** Outdated when the workers, their order or their photos have changed */
  file: TagihanMergedFile | null;
}

// ---------------------------------------------------------------------------
// Documents already used by a Tagihan
// ---------------------------------------------------------------------------

export const DocumentUsageQuerySchema = z.object({
  /** Comma-separated uuids of ERP documents and/or purchase orders */
  uuids: z
    .string()
    .transform((value) => value.split(","))
    .pipe(z.array(z.string().uuid()).min(1).max(100)),
});
export type DocumentUsageQuery = z.infer<typeof DocumentUsageQuerySchema>;

export interface DocumentTagihan {
  uuid: string;
  documentNumber: string;
  type: string;
}

/** Tagihan per document uuid; documents without one are left out */
export type DocumentUsage = Record<string, DocumentTagihan[]>;
