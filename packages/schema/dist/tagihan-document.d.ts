import { z } from "zod";
export declare const TagihanDocumentPurposeEnum: z.ZodEnum<["SURAT_PERMOHONAN", "TANDA_TERIMA", "BERITA_ACARA_RAMPUNG", "FORM_KUALITAS"]>;
export type TagihanDocumentPurpose = z.infer<typeof TagihanDocumentPurposeEnum>;
export declare const TAGIHAN_PURPOSE_LABELS: Record<TagihanDocumentPurpose, string>;
/**
 * Rebagging and Reproses pair OUT (input) with IN (result) documents, so they
 * support excluding items, splitting costs and editing the printed quantity.
 */
export declare function isReprocessTagihanType(type?: string | null): boolean;
/** Whole rupiah, so the parts always add up to the Tagihan total */
export declare function costComponentSubtotal(quantity: number, costPerUnit: number): number;
/**
 * Tagihan usage fields for DocumentTemplate create/update.
 * tagihanType null means the template applies to every Tagihan type.
 */
export declare const TagihanTemplateUsageSchema: z.ZodObject<{
    tagihanPurpose: z.ZodOptional<z.ZodEffects<z.ZodNullable<z.ZodEnum<["SURAT_PERMOHONAN", "TANDA_TERIMA", "BERITA_ACARA_RAMPUNG", "FORM_KUALITAS"]>>, "SURAT_PERMOHONAN" | "TANDA_TERIMA" | "BERITA_ACARA_RAMPUNG" | "FORM_KUALITAS" | null, unknown>>;
    tagihanType: z.ZodOptional<z.ZodEffects<z.ZodNullable<z.ZodEnum<["LOADING", "UNLOADING", "REBAGGING", "REPROSES", "OVERSTAPEL"]>>, "LOADING" | "UNLOADING" | "REBAGGING" | "REPROSES" | "OVERSTAPEL" | null, unknown>>;
}, "strip", z.ZodTypeAny, {
    tagihanPurpose?: "SURAT_PERMOHONAN" | "TANDA_TERIMA" | "BERITA_ACARA_RAMPUNG" | "FORM_KUALITAS" | null | undefined;
    tagihanType?: "LOADING" | "UNLOADING" | "REBAGGING" | "REPROSES" | "OVERSTAPEL" | null | undefined;
}, {
    tagihanPurpose?: unknown;
    tagihanType?: unknown;
}>;
export type TagihanTemplateUsageInput = z.infer<typeof TagihanTemplateUsageSchema>;
/** Whole rupiah; Tagihan amounts are stored as Float. */
export declare function toRupiahInteger(value: number): number;
/** 2268000 -> "2.268.000" */
export declare function formatNumberId(value: number, maximumFractionDigits?: number): string;
/**
 * Parse an Indonesian number ("49.500,5" -> 49500.5). Returns null for anything
 * ambiguous, such as a dot that is not a thousands separator ("49500.5").
 */
export declare function parseNumberId(value: unknown): number | null;
/** 2268000 -> "Rp 2.268.000" */
export declare function formatRupiah(value: number): string;
/**
 * Indonesian number words for the integer part, e.g. 2268000 ->
 * "dua juta dua ratus enam puluh delapan ribu".
 */
export declare function terbilang(value: number): string;
/** "Dua Juta Dua Ratus Enam Puluh Delapan Ribu Rupiah" */
export declare function terbilangRupiah(value: number): string;
/** "12 Oktober 2026" in the given IANA time zone (defaults to runtime zone). */
export declare function formatTanggalId(date: Date | string, timeZone?: string): string;
/** "Oktober 2026" */
export declare function formatBulanTahunId(date: Date | string, timeZone?: string): string;
/**
 * Periode label from a date range:
 * same month -> "Oktober 2026"; same year -> "Agustus - Oktober 2026";
 * otherwise "Desember 2025 - Januari 2026".
 */
export declare function formatPeriodeId(start: Date | string, end: Date | string, timeZone?: string): string;
/**
 * Suggest the next surat number by incrementing the first number group
 * (the running sequence in formats like "045/BLG/KC.BJM/X/2026"), keeping
 * zero padding. Returns "" when there is nothing to increment.
 */
export declare function suggestNextNomorSurat(last?: string | null): string;
/**
 * Running sequence, month and year of an SDI number,
 * e.g. "SDI- 28/16200/11/2026" -> { seq: 28, month: 11, year: 2026 }
 */
export declare function parseSdiNomorSurat(value?: string | null): {
    seq: number;
    month: number | null;
    year: number | null;
} | null;
/**
 * Suggested SDI number for the given month. The running sequence restarts
 * every month: highest sequence already used in that month + 1, otherwise 1,
 * formatted like the most recent SDI number.
 */
export declare function suggestSdiNomorSurat(recentNumbers: string[], month: number, year: number): string;
/**
 * Next SDI number after `last`: running sequence + 1 and the trailing
 * "/MM/YYYY" moved to the given month, keeping the original spacing and
 * zero padding ("SDI-28/16200/11/2026" -> "SDI-29/16200/12/2026").
 */
export declare function nextSdiNomorSurat(last: string | null | undefined, month: number, year: number): string;
export interface WorkerAllocation {
    id: string;
    amount: number;
}
/**
 * Split the total evenly, rounding each share down to the nearest Rp100;
 * the remainder recipient (default: first worker) takes the leftover so the
 * sum always equals the total.
 */
export declare function allocateWorkerPayments(totalPayment: number, workerIds: string[], remainderId?: string | null): WorkerAllocation[];
/** Difference between the allocated sum and the expected total (0 = valid). */
export declare function allocationDifference(totalPayment: number, allocations: Array<{
    amount: number;
}>): number;
export interface TagihanTemplateTagContract {
    /** Upload is rejected when any of these keys is missing */
    required: string[];
    /** Keys the system can autofill; unused ones are reported as a warning */
    standard: string[];
}
export declare const TAGIHAN_TEMPLATE_TAGS: Record<TagihanDocumentPurpose, TagihanTemplateTagContract>;
/**
 * Tag names used by existing templates, mapped to standard keys (lowercase,
 * top-level only). Matching is case-insensitive before aliases apply.
 */
export declare const TAGIHAN_TEMPLATE_KEY_ALIASES: Record<TagihanDocumentPurpose, Record<string, string>>;
/**
 * Standard key for a template tag ("TANGGAL" -> "tanggal_surat",
 * "RINCIAN.KOMODITAS" -> "rincian.komoditas"), or null when it is custom.
 */
export declare function canonicalTagihanKey(purpose: TagihanDocumentPurpose, key: string): string | null;
export interface TemplateTagCheckResult {
    isValid: boolean;
    missingRequired: string[];
    unusedStandard: string[];
    /** Template keys outside the contract; shown as manual fields in the modal */
    customKeys: string[];
}
/** Check extracted placeholder keys (loop children are dotted, e.g. "buruh.nama"). */
export declare function checkTagihanTemplateTags(purpose: TagihanDocumentPurpose, templateKeys: string[]): TemplateTagCheckResult;
/**
 * Copy standard values onto the template's own tag names (docxtemplater tags
 * are case-sensitive), including field names inside loop rows.
 */
export declare function expandToTemplateKeys(purpose: TagihanDocumentPurpose, values: Record<string, any>, templateKeys: string[]): Record<string, any>;
export declare const TagihanDocumentQuerySchema: z.ZodObject<{
    purpose: z.ZodEnum<["SURAT_PERMOHONAN", "TANDA_TERIMA", "BERITA_ACARA_RAMPUNG", "FORM_KUALITAS"]>;
    templateUuid: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    purpose: "SURAT_PERMOHONAN" | "TANDA_TERIMA" | "BERITA_ACARA_RAMPUNG" | "FORM_KUALITAS";
    templateUuid?: string | undefined;
}, {
    purpose: "SURAT_PERMOHONAN" | "TANDA_TERIMA" | "BERITA_ACARA_RAMPUNG" | "FORM_KUALITAS";
    templateUuid?: string | undefined;
}>;
export type TagihanDocumentQueryInput = z.infer<typeof TagihanDocumentQuerySchema>;
export declare const TagihanDocumentHistoryQuerySchema: z.ZodObject<{
    purpose: z.ZodOptional<z.ZodEnum<["SURAT_PERMOHONAN", "TANDA_TERIMA", "BERITA_ACARA_RAMPUNG", "FORM_KUALITAS"]>>;
}, "strip", z.ZodTypeAny, {
    purpose?: "SURAT_PERMOHONAN" | "TANDA_TERIMA" | "BERITA_ACARA_RAMPUNG" | "FORM_KUALITAS" | undefined;
}, {
    purpose?: "SURAT_PERMOHONAN" | "TANDA_TERIMA" | "BERITA_ACARA_RAMPUNG" | "FORM_KUALITAS" | undefined;
}>;
export type TagihanDocumentHistoryQueryInput = z.infer<typeof TagihanDocumentHistoryQuerySchema>;
/** Standard keys the user may edit; every other standard key is derived from the Tagihan */
export declare const TAGIHAN_EDITABLE_KEYS: Record<TagihanDocumentPurpose, string[]>;
/** Documents that print the billed quantity and its rate */
export type QuantityPurpose = "SURAT_PERMOHONAN" | "TANDA_TERIMA";
/** Printed quantity key; editable for Rebagging/Reproses only */
export declare const TAGIHAN_QUANTITY_KEY: Record<QuantityPurpose, string>;
/** Rate key recomputed from the unchanged amount when the quantity is edited */
export declare const TAGIHAN_RATE_KEY: Record<QuantityPurpose, string>;
export declare function editableTagihanKeys(purpose: QuantityPurpose, type?: string | null): string[];
/** Formatted rate for an edited quantity, or null when the quantity is invalid */
export declare function rateForQuantity(amount: number, quantity: unknown): string | null;
export interface TagihanDocumentTemplateOption {
    uuid: string;
    code: string;
    name: string;
    description: string | null;
    version: number;
    tagihanType: string | null;
    isWarehouseSpecific: boolean;
    placeholderSchema: Array<{
        key: string;
        label: string;
        type: string;
        required: boolean;
    }>;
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
    template: {
        name: string;
        version: number;
    } | null;
    generator: {
        name: string;
    } | null;
    files: Array<{
        uuid: string;
        fileName: string;
        mimeType: string;
    }>;
    /** Receiving document of a Form Kualitas */
    documentReferenceUuid: string | null;
}
export declare const GenerateSuratPermohonanSchema: z.ZodObject<{
    templateUuid: z.ZodString;
    values: z.ZodEffects<z.ZodRecord<z.ZodString, z.ZodAny>, Record<string, any>, Record<string, any>>;
    rincianKuantum: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
}, "strip", z.ZodTypeAny, {
    templateUuid: string;
    values: Record<string, any>;
    rincianKuantum?: string[] | undefined;
}, {
    templateUuid: string;
    values: Record<string, any>;
    rincianKuantum?: string[] | undefined;
}>;
export type GenerateSuratPermohonanInput = z.infer<typeof GenerateSuratPermohonanSchema>;
export declare const TandaTerimaRecipientSchema: z.ZodObject<{
    buruhUuid: z.ZodString;
    amount: z.ZodNumber;
    componentAmounts: z.ZodOptional<z.ZodArray<z.ZodNumber, "many">>;
}, "strip", z.ZodTypeAny, {
    buruhUuid: string;
    amount: number;
    componentAmounts?: number[] | undefined;
}, {
    buruhUuid: string;
    amount: number;
    componentAmounts?: number[] | undefined;
}>;
export type TandaTerimaRecipientInput = z.infer<typeof TandaTerimaRecipientSchema>;
export declare const GenerateTandaTerimaSchema: z.ZodEffects<z.ZodObject<{
    templateUuid: z.ZodOptional<z.ZodString>;
    componentUuids: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    componentKuantum: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    recipients: z.ZodArray<z.ZodObject<{
        buruhUuid: z.ZodString;
        amount: z.ZodNumber;
        componentAmounts: z.ZodOptional<z.ZodArray<z.ZodNumber, "many">>;
    }, "strip", z.ZodTypeAny, {
        buruhUuid: string;
        amount: number;
        componentAmounts?: number[] | undefined;
    }, {
        buruhUuid: string;
        amount: number;
        componentAmounts?: number[] | undefined;
    }>, "many">;
    remainderBuruhUuid: z.ZodString;
    values: z.ZodDefault<z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodAny>>>;
}, "strip", z.ZodTypeAny, {
    values: Record<string, any>;
    recipients: {
        buruhUuid: string;
        amount: number;
        componentAmounts?: number[] | undefined;
    }[];
    remainderBuruhUuid: string;
    templateUuid?: string | undefined;
    componentUuids?: string[] | undefined;
    componentKuantum?: string[] | undefined;
}, {
    recipients: {
        buruhUuid: string;
        amount: number;
        componentAmounts?: number[] | undefined;
    }[];
    remainderBuruhUuid: string;
    templateUuid?: string | undefined;
    values?: Record<string, any> | undefined;
    componentUuids?: string[] | undefined;
    componentKuantum?: string[] | undefined;
}>, {
    values: Record<string, any>;
    recipients: {
        buruhUuid: string;
        amount: number;
        componentAmounts?: number[] | undefined;
    }[];
    remainderBuruhUuid: string;
    templateUuid?: string | undefined;
    componentUuids?: string[] | undefined;
    componentKuantum?: string[] | undefined;
}, {
    recipients: {
        buruhUuid: string;
        amount: number;
        componentAmounts?: number[] | undefined;
    }[];
    remainderBuruhUuid: string;
    templateUuid?: string | undefined;
    values?: Record<string, any> | undefined;
    componentUuids?: string[] | undefined;
    componentKuantum?: string[] | undefined;
}>;
export type GenerateTandaTerimaInput = z.infer<typeof GenerateTandaTerimaSchema>;
/** Calendar date of an instant in the given zone, as "YYYY-MM-DD" for date inputs */
export declare function toIsoDateIn(date: Date | string, timeZone?: string): string;
/** "2026-08-21" -> Jumat / Dua Puluh Satu / Agustus / Dua Ribu Dua Puluh Enam / 21-08-2026 */
export declare function spellIsoDate(value: string): {
    hari: string;
    tanggal: string;
    bulan: string;
    tahun: string;
    angka: string;
    lengkap: string;
    tahunAngka: string;
};
/** Percentage with a comma or dot as decimal separator; null when it is not 0-100 */
export declare function parsePercentId(value: string): number | null;
/** Mean of the moisture readings; "" until all of them are filled in */
export declare function averagePercentId(values: string[]): string;
export declare const BeritaAcaraRowSchema: z.ZodObject<{
    gudang: z.ZodString;
    jenis: z.ZodString;
    jumlahSebelum: z.ZodEffects<z.ZodString, string, string>;
    /** Pack size in Kg */
    kemasanSebelum: z.ZodEffects<z.ZodString, string, string>;
    kuantumSebelum: z.ZodEffects<z.ZodString, string, string>;
    jumlahSetelah: z.ZodEffects<z.ZodString, string, string>;
    kemasanSetelah: z.ZodEffects<z.ZodString, string, string>;
    kuantumSetelah: z.ZodEffects<z.ZodString, string, string>;
}, "strip", z.ZodTypeAny, {
    gudang: string;
    jenis: string;
    jumlahSebelum: string;
    kemasanSebelum: string;
    kuantumSebelum: string;
    jumlahSetelah: string;
    kemasanSetelah: string;
    kuantumSetelah: string;
}, {
    gudang: string;
    jenis: string;
    jumlahSebelum: string;
    kemasanSebelum: string;
    kuantumSebelum: string;
    jumlahSetelah: string;
    kemasanSetelah: string;
    kuantumSetelah: string;
}>;
export type BeritaAcaraRow = z.infer<typeof BeritaAcaraRowSchema>;
export declare const BeritaAcaraFieldsSchema: z.ZodObject<{
    nomorBa: z.ZodString;
    tanggal: z.ZodEffects<z.ZodString, string, string>;
    nomorMo: z.ZodString;
    komoditas: z.ZodString;
    rincian: z.ZodArray<z.ZodObject<{
        gudang: z.ZodString;
        jenis: z.ZodString;
        jumlahSebelum: z.ZodEffects<z.ZodString, string, string>;
        /** Pack size in Kg */
        kemasanSebelum: z.ZodEffects<z.ZodString, string, string>;
        kuantumSebelum: z.ZodEffects<z.ZodString, string, string>;
        jumlahSetelah: z.ZodEffects<z.ZodString, string, string>;
        kemasanSetelah: z.ZodEffects<z.ZodString, string, string>;
        kuantumSetelah: z.ZodEffects<z.ZodString, string, string>;
    }, "strip", z.ZodTypeAny, {
        gudang: string;
        jenis: string;
        jumlahSebelum: string;
        kemasanSebelum: string;
        kuantumSebelum: string;
        jumlahSetelah: string;
        kemasanSetelah: string;
        kuantumSetelah: string;
    }, {
        gudang: string;
        jenis: string;
        jumlahSebelum: string;
        kemasanSebelum: string;
        kuantumSebelum: string;
        jumlahSetelah: string;
        kemasanSetelah: string;
        kuantumSetelah: string;
    }>, "many">;
    kanwil: z.ZodString;
    pemimpin: z.ZodString;
    kota: z.ZodString;
    /** Without a day, space is left to write it by hand */
    tanggalTtd: z.ZodString;
}, "strip", z.ZodTypeAny, {
    komoditas: string;
    rincian: {
        gudang: string;
        jenis: string;
        jumlahSebelum: string;
        kemasanSebelum: string;
        kuantumSebelum: string;
        jumlahSetelah: string;
        kemasanSetelah: string;
        kuantumSetelah: string;
    }[];
    tanggal: string;
    kanwil: string;
    kota: string;
    pemimpin: string;
    nomorBa: string;
    nomorMo: string;
    tanggalTtd: string;
}, {
    komoditas: string;
    rincian: {
        gudang: string;
        jenis: string;
        jumlahSebelum: string;
        kemasanSebelum: string;
        kuantumSebelum: string;
        jumlahSetelah: string;
        kemasanSetelah: string;
        kuantumSetelah: string;
    }[];
    tanggal: string;
    kanwil: string;
    kota: string;
    pemimpin: string;
    nomorBa: string;
    nomorMo: string;
    tanggalTtd: string;
}>;
export type BeritaAcaraFields = z.infer<typeof BeritaAcaraFieldsSchema>;
export declare const GenerateBeritaAcaraSchema: z.ZodObject<{
    nomorBa: z.ZodString;
    tanggal: z.ZodEffects<z.ZodString, string, string>;
    nomorMo: z.ZodString;
    komoditas: z.ZodString;
    rincian: z.ZodArray<z.ZodObject<{
        gudang: z.ZodString;
        jenis: z.ZodString;
        jumlahSebelum: z.ZodEffects<z.ZodString, string, string>;
        /** Pack size in Kg */
        kemasanSebelum: z.ZodEffects<z.ZodString, string, string>;
        kuantumSebelum: z.ZodEffects<z.ZodString, string, string>;
        jumlahSetelah: z.ZodEffects<z.ZodString, string, string>;
        kemasanSetelah: z.ZodEffects<z.ZodString, string, string>;
        kuantumSetelah: z.ZodEffects<z.ZodString, string, string>;
    }, "strip", z.ZodTypeAny, {
        gudang: string;
        jenis: string;
        jumlahSebelum: string;
        kemasanSebelum: string;
        kuantumSebelum: string;
        jumlahSetelah: string;
        kemasanSetelah: string;
        kuantumSetelah: string;
    }, {
        gudang: string;
        jenis: string;
        jumlahSebelum: string;
        kemasanSebelum: string;
        kuantumSebelum: string;
        jumlahSetelah: string;
        kemasanSetelah: string;
        kuantumSetelah: string;
    }>, "many">;
    kanwil: z.ZodString;
    pemimpin: z.ZodString;
    kota: z.ZodString;
    /** Without a day, space is left to write it by hand */
    tanggalTtd: z.ZodString;
} & {
    templateUuid: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    komoditas: string;
    rincian: {
        gudang: string;
        jenis: string;
        jumlahSebelum: string;
        kemasanSebelum: string;
        kuantumSebelum: string;
        jumlahSetelah: string;
        kemasanSetelah: string;
        kuantumSetelah: string;
    }[];
    tanggal: string;
    kanwil: string;
    kota: string;
    pemimpin: string;
    nomorBa: string;
    nomorMo: string;
    tanggalTtd: string;
    templateUuid?: string | undefined;
}, {
    komoditas: string;
    rincian: {
        gudang: string;
        jenis: string;
        jumlahSebelum: string;
        kemasanSebelum: string;
        kuantumSebelum: string;
        jumlahSetelah: string;
        kemasanSetelah: string;
        kuantumSetelah: string;
    }[];
    tanggal: string;
    kanwil: string;
    kota: string;
    pemimpin: string;
    nomorBa: string;
    nomorMo: string;
    tanggalTtd: string;
    templateUuid?: string | undefined;
}>;
export type GenerateBeritaAcaraInput = z.infer<typeof GenerateBeritaAcaraSchema>;
/** Inspection answers; left empty they print as a choice to circle by hand */
export declare const KUALITAS_CHOICES: readonly [{
    readonly key: "kemasanJahitan";
    readonly tag: "kemasan_jahitan";
    readonly label: "Kemasan baik dan terjahit sempurna";
    readonly options: readonly ["Sesuai", "Tidak"];
    readonly blank: "Sesuai / Tidak";
}, {
    readonly key: "hama";
    readonly tag: "hama";
    readonly label: "Hama/penyakit";
    readonly options: readonly ["Ya", "Tidak"];
    readonly blank: "Ya/Tidak";
}, {
    readonly key: "bau";
    readonly tag: "bau";
    readonly label: "Bau busuk/asing";
    readonly options: readonly ["Ya", "Tidak"];
    readonly blank: "Ya/Tidak";
}, {
    readonly key: "bahanKimia";
    readonly tag: "bahan_kimia";
    readonly label: "Bahan kimia";
    readonly options: readonly ["Ada", "Tidak"];
    readonly blank: "Ada/Tidak";
}, {
    readonly key: "dedak";
    readonly tag: "dedak";
    readonly label: "Dedak/katul";
    readonly options: readonly ["Ada", "Tidak"];
    readonly blank: "Ada/Tidak";
}];
export declare const FormKualitasFieldsSchema: z.ZodObject<{
    nomor: z.ZodString;
    tanggal: z.ZodEffects<z.ZodString, string, string>;
    lokasi: z.ZodString;
    komoditi: z.ZodString;
    netto: z.ZodString;
    petugas: z.ZodString;
    kemasanJahitan: z.ZodEnum<["", "Sesuai", "Tidak"]>;
    hama: z.ZodEnum<["", "Ya", "Tidak"]>;
    bau: z.ZodEnum<["", "Ya", "Tidak"]>;
    bahanKimia: z.ZodEnum<["", "Ada", "Tidak"]>;
    dedak: z.ZodEnum<["", "Ada", "Tidak"]>;
    kadarAir1: z.ZodEffects<z.ZodString, string, string>;
    kadarAir2: z.ZodEffects<z.ZodString, string, string>;
    kadarAir3: z.ZodEffects<z.ZodString, string, string>;
    butirPatah: z.ZodEffects<z.ZodString, string, string>;
}, "strip", z.ZodTypeAny, {
    tanggal: string;
    komoditi: string;
    nomor: string;
    lokasi: string;
    netto: string;
    hama: "" | "Tidak" | "Ya";
    bau: "" | "Tidak" | "Ya";
    dedak: "" | "Tidak" | "Ada";
    petugas: string;
    kemasanJahitan: "" | "Sesuai" | "Tidak";
    bahanKimia: "" | "Tidak" | "Ada";
    kadarAir1: string;
    kadarAir2: string;
    kadarAir3: string;
    butirPatah: string;
}, {
    tanggal: string;
    komoditi: string;
    nomor: string;
    lokasi: string;
    netto: string;
    hama: "" | "Tidak" | "Ya";
    bau: "" | "Tidak" | "Ya";
    dedak: "" | "Tidak" | "Ada";
    petugas: string;
    kemasanJahitan: "" | "Sesuai" | "Tidak";
    bahanKimia: "" | "Tidak" | "Ada";
    kadarAir1: string;
    kadarAir2: string;
    kadarAir3: string;
    butirPatah: string;
}>;
export type FormKualitasFields = z.infer<typeof FormKualitasFieldsSchema>;
export interface FormKualitasPrefill {
    documentReferenceUuid: string;
    documentNumber: string;
    fields: FormKualitasFields;
}
export declare const GenerateFormKualitasSchema: z.ZodObject<{
    templateUuid: z.ZodOptional<z.ZodString>;
    forms: z.ZodEffects<z.ZodArray<z.ZodObject<{
        nomor: z.ZodString;
        tanggal: z.ZodEffects<z.ZodString, string, string>;
        lokasi: z.ZodString;
        komoditi: z.ZodString;
        netto: z.ZodString;
        petugas: z.ZodString;
        kemasanJahitan: z.ZodEnum<["", "Sesuai", "Tidak"]>;
        hama: z.ZodEnum<["", "Ya", "Tidak"]>;
        bau: z.ZodEnum<["", "Ya", "Tidak"]>;
        bahanKimia: z.ZodEnum<["", "Ada", "Tidak"]>;
        dedak: z.ZodEnum<["", "Ada", "Tidak"]>;
        kadarAir1: z.ZodEffects<z.ZodString, string, string>;
        kadarAir2: z.ZodEffects<z.ZodString, string, string>;
        kadarAir3: z.ZodEffects<z.ZodString, string, string>;
        butirPatah: z.ZodEffects<z.ZodString, string, string>;
    } & {
        documentReferenceUuid: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        tanggal: string;
        komoditi: string;
        nomor: string;
        lokasi: string;
        netto: string;
        hama: "" | "Tidak" | "Ya";
        bau: "" | "Tidak" | "Ya";
        dedak: "" | "Tidak" | "Ada";
        petugas: string;
        kemasanJahitan: "" | "Sesuai" | "Tidak";
        bahanKimia: "" | "Tidak" | "Ada";
        kadarAir1: string;
        kadarAir2: string;
        kadarAir3: string;
        butirPatah: string;
        documentReferenceUuid: string;
    }, {
        tanggal: string;
        komoditi: string;
        nomor: string;
        lokasi: string;
        netto: string;
        hama: "" | "Tidak" | "Ya";
        bau: "" | "Tidak" | "Ya";
        dedak: "" | "Tidak" | "Ada";
        petugas: string;
        kemasanJahitan: "" | "Sesuai" | "Tidak";
        bahanKimia: "" | "Tidak" | "Ada";
        kadarAir1: string;
        kadarAir2: string;
        kadarAir3: string;
        butirPatah: string;
        documentReferenceUuid: string;
    }>, "many">, {
        tanggal: string;
        komoditi: string;
        nomor: string;
        lokasi: string;
        netto: string;
        hama: "" | "Tidak" | "Ya";
        bau: "" | "Tidak" | "Ya";
        dedak: "" | "Tidak" | "Ada";
        petugas: string;
        kemasanJahitan: "" | "Sesuai" | "Tidak";
        bahanKimia: "" | "Tidak" | "Ada";
        kadarAir1: string;
        kadarAir2: string;
        kadarAir3: string;
        butirPatah: string;
        documentReferenceUuid: string;
    }[], {
        tanggal: string;
        komoditi: string;
        nomor: string;
        lokasi: string;
        netto: string;
        hama: "" | "Tidak" | "Ya";
        bau: "" | "Tidak" | "Ya";
        dedak: "" | "Tidak" | "Ada";
        petugas: string;
        kemasanJahitan: "" | "Sesuai" | "Tidak";
        bahanKimia: "" | "Tidak" | "Ada";
        kadarAir1: string;
        kadarAir2: string;
        kadarAir3: string;
        butirPatah: string;
        documentReferenceUuid: string;
    }[]>;
}, "strip", z.ZodTypeAny, {
    forms: {
        tanggal: string;
        komoditi: string;
        nomor: string;
        lokasi: string;
        netto: string;
        hama: "" | "Tidak" | "Ya";
        bau: "" | "Tidak" | "Ya";
        dedak: "" | "Tidak" | "Ada";
        petugas: string;
        kemasanJahitan: "" | "Sesuai" | "Tidak";
        bahanKimia: "" | "Tidak" | "Ada";
        kadarAir1: string;
        kadarAir2: string;
        kadarAir3: string;
        butirPatah: string;
        documentReferenceUuid: string;
    }[];
    templateUuid?: string | undefined;
}, {
    forms: {
        tanggal: string;
        komoditi: string;
        nomor: string;
        lokasi: string;
        netto: string;
        hama: "" | "Tidak" | "Ya";
        bau: "" | "Tidak" | "Ya";
        dedak: "" | "Tidak" | "Ada";
        petugas: string;
        kemasanJahitan: "" | "Sesuai" | "Tidak";
        bahanKimia: "" | "Tidak" | "Ada";
        kadarAir1: string;
        kadarAir2: string;
        kadarAir3: string;
        butirPatah: string;
        documentReferenceUuid: string;
    }[];
    templateUuid?: string | undefined;
}>;
export type GenerateFormKualitasInput = z.infer<typeof GenerateFormKualitasSchema>;
export declare const TagihanMergeOrderSchema: z.ZodArray<z.ZodObject<{
    key: z.ZodString;
    included: z.ZodBoolean;
}, "strip", z.ZodTypeAny, {
    key: string;
    included: boolean;
}, {
    key: string;
    included: boolean;
}>, "many">;
export type TagihanMergeOrder = z.infer<typeof TagihanMergeOrderSchema>;
export declare const MergeTagihanDocumentsSchema: z.ZodObject<{
    items: z.ZodEffects<z.ZodArray<z.ZodObject<{
        key: z.ZodString;
        included: z.ZodBoolean;
    }, "strip", z.ZodTypeAny, {
        key: string;
        included: boolean;
    }, {
        key: string;
        included: boolean;
    }>, "many">, {
        key: string;
        included: boolean;
    }[], {
        key: string;
        included: boolean;
    }[]>;
}, "strip", z.ZodTypeAny, {
    items: {
        key: string;
        included: boolean;
    }[];
}, {
    items: {
        key: string;
        included: boolean;
    }[];
}>;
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
export declare const DocumentUsageQuerySchema: z.ZodObject<{
    /** Comma-separated uuids of ERP documents and/or purchase orders */
    uuids: z.ZodPipeline<z.ZodEffects<z.ZodString, string[], string>, z.ZodArray<z.ZodString, "many">>;
}, "strip", z.ZodTypeAny, {
    uuids: string[];
}, {
    uuids: string;
}>;
export type DocumentUsageQuery = z.infer<typeof DocumentUsageQuerySchema>;
export interface DocumentTagihan {
    uuid: string;
    documentNumber: string;
    type: string;
}
/** Tagihan per document uuid; documents without one are left out */
export type DocumentUsage = Record<string, DocumentTagihan[]>;
//# sourceMappingURL=tagihan-document.d.ts.map