"use strict";
var __assign = (this && this.__assign) || function () {
    __assign = Object.assign || function(t) {
        for (var s, i = 1, n = arguments.length; i < n; i++) {
            s = arguments[i];
            for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p))
                t[p] = s[p];
        }
        return t;
    };
    return __assign.apply(this, arguments);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DocumentUsageQuerySchema = exports.MergeTagihanDocumentsSchema = exports.TagihanMergeOrderSchema = exports.GenerateFormKualitasSchema = exports.FormKualitasFieldsSchema = exports.KUALITAS_CHOICES = exports.GenerateBeritaAcaraSchema = exports.BeritaAcaraFieldsSchema = exports.BeritaAcaraRowSchema = exports.GenerateTandaTerimaSchema = exports.TandaTerimaRecipientSchema = exports.GenerateSuratPermohonanSchema = exports.TAGIHAN_RATE_KEY = exports.TAGIHAN_QUANTITY_KEY = exports.TAGIHAN_EDITABLE_KEYS = exports.TagihanDocumentHistoryQuerySchema = exports.TagihanDocumentQuerySchema = exports.TAGIHAN_TEMPLATE_KEY_ALIASES = exports.TAGIHAN_TEMPLATE_TAGS = exports.TagihanTemplateUsageSchema = exports.TAGIHAN_PURPOSE_LABELS = exports.TagihanDocumentPurposeEnum = void 0;
exports.isReprocessTagihanType = isReprocessTagihanType;
exports.costComponentSubtotal = costComponentSubtotal;
exports.toRupiahInteger = toRupiahInteger;
exports.formatNumberId = formatNumberId;
exports.parseNumberId = parseNumberId;
exports.formatRupiah = formatRupiah;
exports.terbilang = terbilang;
exports.terbilangRupiah = terbilangRupiah;
exports.formatTanggalId = formatTanggalId;
exports.formatBulanTahunId = formatBulanTahunId;
exports.formatPeriodeId = formatPeriodeId;
exports.suggestNextNomorSurat = suggestNextNomorSurat;
exports.parseSdiNomorSurat = parseSdiNomorSurat;
exports.suggestSdiNomorSurat = suggestSdiNomorSurat;
exports.nextSdiNomorSurat = nextSdiNomorSurat;
exports.allocateWorkerPayments = allocateWorkerPayments;
exports.allocationDifference = allocationDifference;
exports.canonicalTagihanKey = canonicalTagihanKey;
exports.checkTagihanTemplateTags = checkTagihanTemplateTags;
exports.expandToTemplateKeys = expandToTemplateKeys;
exports.editableTagihanKeys = editableTagihanKeys;
exports.rateForQuantity = rateForQuantity;
exports.toIsoDateIn = toIsoDateIn;
exports.spellIsoDate = spellIsoDate;
exports.parsePercentId = parsePercentId;
exports.averagePercentId = averagePercentId;
var zod_1 = require("zod");
// Tagihan Document Generation (Surat Permohonan / Tanda Terima)
exports.TagihanDocumentPurposeEnum = zod_1.z.enum([
    "SURAT_PERMOHONAN",
    "TANDA_TERIMA",
    "BERITA_ACARA_RAMPUNG",
    "FORM_KUALITAS",
]);
exports.TAGIHAN_PURPOSE_LABELS = {
    SURAT_PERMOHONAN: "Surat Permohonan Biaya",
    TANDA_TERIMA: "Tanda Terima Upah Buruh",
    BERITA_ACARA_RAMPUNG: "Berita Acara Rampung",
    FORM_KUALITAS: "Form Analisa Kualitas Beras",
};
// Local copy avoids a runtime circular import with index.ts; the check below
// fails compilation if it drifts from TagihanTypeEnum.
var TAGIHAN_TYPES = ["LOADING", "UNLOADING", "REBAGGING", "REPROSES", "OVERSTAPEL"];
var _tagihanTypesInSync = true;
void _tagihanTypesInSync;
/**
 * Rebagging and Reproses pair OUT (input) with IN (result) documents, so they
 * support excluding items, splitting costs and editing the printed quantity.
 */
function isReprocessTagihanType(type) {
    return type === "REBAGGING" || type === "REPROSES";
}
/** Whole rupiah, so the parts always add up to the Tagihan total */
function costComponentSubtotal(quantity, costPerUnit) {
    return toRupiahInteger((Number(quantity) || 0) * (Number(costPerUnit) || 0));
}
// Multipart forms send "" for an unselected option; treat it as "not set"
var emptyToNull = function (v) { return (v === "" ? null : v); };
/**
 * Tagihan usage fields for DocumentTemplate create/update.
 * tagihanType null means the template applies to every Tagihan type.
 */
exports.TagihanTemplateUsageSchema = zod_1.z.object({
    tagihanPurpose: zod_1.z.preprocess(emptyToNull, exports.TagihanDocumentPurposeEnum.nullable()).optional(),
    tagihanType: zod_1.z.preprocess(emptyToNull, zod_1.z.enum(TAGIHAN_TYPES).nullable()).optional(),
});
// ---------------------------------------------------------------------------
// Formatting helpers (shared so the modal preview matches the generated file)
// ---------------------------------------------------------------------------
var BULAN = [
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
function toRupiahInteger(value) {
    return Math.round(Number(value) || 0);
}
/** 2268000 -> "2.268.000" */
function formatNumberId(value, maximumFractionDigits) {
    if (maximumFractionDigits === void 0) { maximumFractionDigits = 0; }
    return new Intl.NumberFormat("id-ID", { maximumFractionDigits: maximumFractionDigits }).format(Number(value) || 0);
}
/**
 * Parse an Indonesian number ("49.500,5" -> 49500.5). Returns null for anything
 * ambiguous, such as a dot that is not a thousands separator ("49500.5").
 */
function parseNumberId(value) {
    var text = String(value === null || value === undefined ? "" : value).trim();
    if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(text))
        return null;
    return Number(text.replace(/\./g, "").replace(",", "."));
}
/** 2268000 -> "Rp 2.268.000" */
function formatRupiah(value) {
    return "Rp ".concat(formatNumberId(toRupiahInteger(value)));
}
var SATUAN = [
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
function terbilangBelowThousand(n) {
    if (n < 12)
        return SATUAN[n];
    if (n < 20)
        return "".concat(SATUAN[n - 10], " belas");
    if (n < 100) {
        var rest_1 = n % 10;
        return "".concat(SATUAN[Math.floor(n / 10)], " puluh").concat(rest_1 ? " ".concat(SATUAN[rest_1]) : "");
    }
    var hundreds = Math.floor(n / 100);
    var rest = n % 100;
    var head = hundreds === 1 ? "seratus" : "".concat(SATUAN[hundreds], " ratus");
    return rest ? "".concat(head, " ").concat(terbilangBelowThousand(rest)) : head;
}
var SKALA = [
    [1000000000000, "triliun"],
    [1000000000, "miliar"],
    [1000000, "juta"],
    [1000, "ribu"],
];
/**
 * Indonesian number words for the integer part, e.g. 2268000 ->
 * "dua juta dua ratus enam puluh delapan ribu".
 */
function terbilang(value) {
    var n = Math.floor(Math.abs(Number(value) || 0));
    if (n === 0)
        return "nol";
    var parts = [];
    for (var _i = 0, SKALA_1 = SKALA; _i < SKALA_1.length; _i++) {
        var _a = SKALA_1[_i], size = _a[0], name_1 = _a[1];
        if (n >= size) {
            var count = Math.floor(n / size);
            n %= size;
            // "seribu", not "satu ribu"; larger scales keep "satu juta"
            parts.push(size === 1000 && count === 1 ? "seribu" : "".concat(terbilang(count), " ").concat(name_1));
        }
    }
    if (n > 0)
        parts.push(terbilangBelowThousand(n));
    var words = parts.join(" ");
    return value < 0 ? "minus ".concat(words) : words;
}
/** "Dua Juta Dua Ratus Enam Puluh Delapan Ribu Rupiah" */
function terbilangRupiah(value) {
    var words = "".concat(terbilang(toRupiahInteger(value)), " rupiah");
    return words.replace(/\b\w/g, function (c) { return c.toUpperCase(); });
}
// The schema package compiles against the ES5 lib, so stick to ES5-typed APIs
var toDate = function (value) {
    return value instanceof Date ? value : new Date(value);
};
function datePartsIn(date, timeZone) {
    // en-US numeric renders as "M/D/YYYY"
    var _a = new Intl.DateTimeFormat("en-US", {
        timeZone: timeZone,
        year: "numeric",
        month: "numeric",
        day: "numeric",
    })
        .format(date)
        .split("/")
        .map(Number), month = _a[0], day = _a[1], year = _a[2];
    return { day: day, month: month, year: year };
}
/** "12 Oktober 2026" in the given IANA time zone (defaults to runtime zone). */
function formatTanggalId(date, timeZone) {
    var _a = datePartsIn(toDate(date), timeZone), day = _a.day, month = _a.month, year = _a.year;
    return "".concat(day, " ").concat(BULAN[month - 1], " ").concat(year);
}
/** "Oktober 2026" */
function formatBulanTahunId(date, timeZone) {
    var _a = datePartsIn(toDate(date), timeZone), month = _a.month, year = _a.year;
    return "".concat(BULAN[month - 1], " ").concat(year);
}
/**
 * Periode label from a date range:
 * same month -> "Oktober 2026"; same year -> "Agustus - Oktober 2026";
 * otherwise "Desember 2025 - Januari 2026".
 */
function formatPeriodeId(start, end, timeZone) {
    var a = datePartsIn(toDate(start), timeZone);
    var b = datePartsIn(toDate(end), timeZone);
    if (a.year === b.year && a.month === b.month)
        return "".concat(BULAN[a.month - 1], " ").concat(a.year);
    if (a.year === b.year)
        return "".concat(BULAN[a.month - 1], " - ").concat(BULAN[b.month - 1], " ").concat(b.year);
    return "".concat(BULAN[a.month - 1], " ").concat(a.year, " - ").concat(BULAN[b.month - 1], " ").concat(b.year);
}
/**
 * Suggest the next surat number by incrementing the first number group
 * (the running sequence in formats like "045/BLG/KC.BJM/X/2026"), keeping
 * zero padding. Returns "" when there is nothing to increment.
 */
function suggestNextNomorSurat(last) {
    if (!last)
        return "";
    var match = last.match(/\d+/);
    if (!match || match.index === undefined)
        return "";
    var next = String(Number(match[0]) + 1);
    while (next.length < match[0].length)
        next = "0".concat(next);
    return last.slice(0, match.index) + next + last.slice(match.index + match[0].length);
}
/**
 * Running sequence, month and year of an SDI number,
 * e.g. "SDI- 28/16200/11/2026" -> { seq: 28, month: 11, year: 2026 }
 */
function parseSdiNomorSurat(value) {
    if (!value || !/^\s*SDI\b/i.test(value))
        return null;
    var seq = value.match(/\d+/);
    if (!seq)
        return null;
    var period = value.match(/\/\s*(\d{1,2})\s*\/\s*(\d{4})\s*$/);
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
function suggestSdiNomorSurat(recentNumbers, month, year) {
    var best = null;
    var latest = null;
    for (var _i = 0, recentNumbers_1 = recentNumbers; _i < recentNumbers_1.length; _i++) {
        var number = recentNumbers_1[_i];
        var parsed = parseSdiNomorSurat(number);
        if (!parsed)
            continue;
        if (latest === null)
            latest = number;
        if (parsed.month === month && parsed.year === year && (!best || parsed.seq > best.seq)) {
            best = { number: number, seq: parsed.seq };
        }
    }
    if (best)
        return nextSdiNomorSurat(best.number, month, year);
    if (!latest)
        return "";
    // New month: zero the sequence (keeping its width) so the next one is 1
    var zeroed = latest.replace(/\d+/, function (digits) { return digits.replace(/\d/g, "0"); });
    return nextSdiNomorSurat(zeroed, month, year);
}
/**
 * Next SDI number after `last`: running sequence + 1 and the trailing
 * "/MM/YYYY" moved to the given month, keeping the original spacing and
 * zero padding ("SDI-28/16200/11/2026" -> "SDI-29/16200/12/2026").
 */
function nextSdiNomorSurat(last, month, year) {
    var next = suggestNextNomorSurat(last);
    if (!next)
        return "";
    return next.replace(/(\/\s*)(\d{1,2})(\s*\/\s*)(\d{4})(\s*)$/, function (_m, a, mm, b, _yyyy, c) {
        return "".concat(a).concat(mm.length === 2 && month < 10 ? "0".concat(month) : String(month)).concat(b).concat(year).concat(c);
    });
}
// ---------------------------------------------------------------------------
// Tanda Terima payment allocation
// ---------------------------------------------------------------------------
function hasDuplicates(values) {
    return values.some(function (v, i) { return values.indexOf(v) !== i; });
}
/**
 * Split the total evenly, rounding each share down to the nearest Rp100;
 * the remainder recipient (default: first worker) takes the leftover so the
 * sum always equals the total.
 */
function allocateWorkerPayments(totalPayment, workerIds, remainderId) {
    if (workerIds.length === 0)
        return [];
    if (hasDuplicates(workerIds)) {
        throw new Error("Daftar buruh mengandung duplikat.");
    }
    var total = toRupiahInteger(totalPayment);
    if (total < 0)
        throw new Error("Total pembayaran tidak boleh negatif.");
    var recipient = remainderId !== null && remainderId !== void 0 ? remainderId : workerIds[0];
    if (workerIds.indexOf(recipient) === -1) {
        throw new Error("Penerima sisa pembayaran harus termasuk buruh yang dipilih.");
    }
    var basePayment = Math.floor(total / workerIds.length / 100) * 100;
    var remainder = total - basePayment * workerIds.length;
    return workerIds.map(function (id) { return ({
        id: id,
        amount: id === recipient ? basePayment + remainder : basePayment,
    }); });
}
/** Difference between the allocated sum and the expected total (0 = valid). */
function allocationDifference(totalPayment, allocations) {
    var sum = allocations.reduce(function (acc, a) { return acc + (Number(a.amount) || 0); }, 0);
    return sum - toRupiahInteger(totalPayment);
}
exports.TAGIHAN_TEMPLATE_TAGS = {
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
exports.TAGIHAN_TEMPLATE_KEY_ALIASES = {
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
var contains = function (list, key) { return list.indexOf(key) !== -1; };
/**
 * Standard key for a template tag ("TANGGAL" -> "tanggal_surat",
 * "RINCIAN.KOMODITAS" -> "rincian.komoditas"), or null when it is custom.
 */
function canonicalTagihanKey(purpose, key) {
    var contract = exports.TAGIHAN_TEMPLATE_TAGS[purpose];
    var known = contract.required.concat(contract.standard);
    var lower = key.toLowerCase();
    if (contains(known, lower))
        return lower;
    var alias = exports.TAGIHAN_TEMPLATE_KEY_ALIASES[purpose][lower];
    return alias && contains(known, alias) ? alias : null;
}
/** Check extracted placeholder keys (loop children are dotted, e.g. "buruh.nama"). */
function checkTagihanTemplateTags(purpose, templateKeys) {
    var contract = exports.TAGIHAN_TEMPLATE_TAGS[purpose];
    var canonical = templateKeys
        .map(function (k) { return canonicalTagihanKey(purpose, k); })
        .filter(function (k) { return k !== null; });
    // Keys nested in a known loop (e.g. "buruh.ganjil.no") are filled per row,
    // never entered manually, so they count as known
    var isKnown = function (key) {
        var parts = key.split(".");
        for (var i = parts.length; i > 0; i--) {
            if (canonicalTagihanKey(purpose, parts.slice(0, i).join(".")) !== null)
                return true;
        }
        return false;
    };
    var missingRequired = contract.required.filter(function (k) { return !contains(canonical, k); });
    return {
        isValid: missingRequired.length === 0,
        missingRequired: missingRequired,
        unusedStandard: contract.standard.filter(function (k) { return !contains(canonical, k) && !contains(contract.required, k); }),
        customKeys: templateKeys.filter(function (k) { return !isKnown(k); }),
    };
}
/**
 * Copy standard values onto the template's own tag names (docxtemplater tags
 * are case-sensitive), including field names inside loop rows.
 */
function expandToTemplateKeys(purpose, values, templateKeys) {
    var out = __assign({}, values);
    var _loop_1 = function (key) {
        if (key.indexOf(".") !== -1)
            return "continue";
        var canonical = canonicalTagihanKey(purpose, key);
        if (!canonical || values[canonical] === undefined)
            return "continue";
        var value = values[canonical];
        if (Array.isArray(value)) {
            // Every segment used below this loop, e.g. "BURUH.GANJIL.NO" -> GANJIL, NO
            var segments_1 = [];
            for (var _a = 0, templateKeys_2 = templateKeys; _a < templateKeys_2.length; _a++) {
                var child = templateKeys_2[_a];
                if (child.indexOf("".concat(key, ".")) !== 0)
                    continue;
                child
                    .slice(key.length + 1)
                    .split(".")
                    .forEach(function (s) {
                    if (!contains(segments_1, s))
                        segments_1.push(s);
                });
            }
            out[key] = value.map(function (row) {
                if (!row || typeof row !== "object")
                    return row;
                var mapped = __assign({}, row);
                segments_1.forEach(function (s) {
                    var lower = s.toLowerCase();
                    if (s !== lower && row[lower] !== undefined)
                        mapped[s] = row[lower];
                });
                return mapped;
            });
        }
        else {
            out[key] = value;
        }
    };
    for (var _i = 0, templateKeys_1 = templateKeys; _i < templateKeys_1.length; _i++) {
        var key = templateKeys_1[_i];
        _loop_1(key);
    }
    return out;
}
// ---------------------------------------------------------------------------
// Request schemas
// ---------------------------------------------------------------------------
exports.TagihanDocumentQuerySchema = zod_1.z.object({
    purpose: exports.TagihanDocumentPurposeEnum,
    // Narrows the nomor surat suggestion to the chosen template
    templateUuid: zod_1.z.string().uuid().optional(),
});
exports.TagihanDocumentHistoryQuerySchema = zod_1.z.object({
    purpose: exports.TagihanDocumentPurposeEnum.optional(),
});
/** Standard keys the user may edit; every other standard key is derived from the Tagihan */
exports.TAGIHAN_EDITABLE_KEYS = {
    // nomor_mo is prefilled from the ERP documents but stays editable in case refFax is empty
    SURAT_PERMOHONAN: ["nomor_surat", "nomor_mo", "tanggal_surat", "periode", "komoditas"],
    TANDA_TERIMA: ["judul", "nama_gudang", "kanwil", "tanggal", "kota", "tanggal_ttd", "kepala_gudang"],
    // These two have their own typed forms instead of free key/value edits
    BERITA_ACARA_RAMPUNG: [],
    FORM_KUALITAS: [],
};
/** Printed quantity key; editable for Rebagging/Reproses only */
exports.TAGIHAN_QUANTITY_KEY = {
    SURAT_PERMOHONAN: "kuantum",
    TANDA_TERIMA: "tonase",
};
/** Rate key recomputed from the unchanged amount when the quantity is edited */
exports.TAGIHAN_RATE_KEY = {
    SURAT_PERMOHONAN: "biaya",
    TANDA_TERIMA: "upah_per_kg",
};
function editableTagihanKeys(purpose, type) {
    var keys = exports.TAGIHAN_EDITABLE_KEYS[purpose];
    return isReprocessTagihanType(type) ? keys.concat(exports.TAGIHAN_QUANTITY_KEY[purpose]) : keys;
}
/** Formatted rate for an edited quantity, or null when the quantity is invalid */
function rateForQuantity(amount, quantity) {
    var parsed = parseNumberId(quantity);
    return parsed !== null && parsed > 0 ? formatNumberId(amount / parsed, 2) : null;
}
exports.GenerateSuratPermohonanSchema = zod_1.z.object({
    templateUuid: zod_1.z.string().uuid("Template wajib dipilih"),
    values: zod_1.z
        .record(zod_1.z.any())
        // Template tags may be upper-case (e.g. NOMOR_SURAT)
        .refine(function (v) {
        return Object.keys(v).some(function (k) { return k.toLowerCase() === "nomor_surat" && typeof v[k] === "string" && v[k].trim().length > 0; });
    }, { message: "Nomor surat wajib diisi", path: ["nomor_surat"] }),
    // Printed quantity per rincian row, in row order (Rebagging/Reproses only)
    rincianKuantum: zod_1.z.array(zod_1.z.string()).optional(),
});
exports.TandaTerimaRecipientSchema = zod_1.z.object({
    buruhUuid: zod_1.z.string().uuid(),
    amount: zod_1.z.number().int("Nominal harus bilangan bulat").nonnegative("Nominal tidak boleh negatif"),
    // Share of each cost component, in componentUuids order; adds up to amount
    componentAmounts: zod_1.z.array(zod_1.z.number().int().nonnegative()).optional(),
});
exports.GenerateTandaTerimaSchema = zod_1.z
    .object({
    templateUuid: zod_1.z.string().uuid().optional(),
    // Columns of a Tagihan split into cost components
    componentUuids: zod_1.z.array(zod_1.z.string().uuid()).optional(),
    // Printed quantity per component, in the same order
    componentKuantum: zod_1.z.array(zod_1.z.string()).optional(),
    recipients: zod_1.z.array(exports.TandaTerimaRecipientSchema).min(1, "Pilih minimal 1 buruh"),
    remainderBuruhUuid: zod_1.z.string().uuid(),
    values: zod_1.z.record(zod_1.z.any()).optional().default({}),
})
    .superRefine(function (data, ctx) {
    var ids = data.recipients.map(function (r) { return r.buruhUuid; });
    if (hasDuplicates(ids)) {
        ctx.addIssue({ code: zod_1.z.ZodIssueCode.custom, path: ["recipients"], message: "Buruh tidak boleh dipilih dua kali" });
    }
    if (ids.indexOf(data.remainderBuruhUuid) === -1) {
        ctx.addIssue({
            code: zod_1.z.ZodIssueCode.custom,
            path: ["remainderBuruhUuid"],
            message: "Penerima sisa pembayaran harus termasuk buruh yang dipilih",
        });
    }
});
// ---------------------------------------------------------------------------
// Dates and percentages typed into the reprocess forms
// ---------------------------------------------------------------------------
var HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
var titleWords = function (s) { return s.replace(/\b\w/g, function (c) { return c.toUpperCase(); }); };
var pad2 = function (n) { return (n < 10 ? "0".concat(n) : String(n)); };
/** Calendar date of an instant in the given zone, as "YYYY-MM-DD" for date inputs */
function toIsoDateIn(date, timeZone) {
    var _a = datePartsIn(toDate(date), timeZone), day = _a.day, month = _a.month, year = _a.year;
    return "".concat(year, "-").concat(pad2(month), "-").concat(pad2(day));
}
function parseIsoDate(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match)
        return null;
    var _a = [Number(match[1]), Number(match[2]), Number(match[3])], year = _a[0], month = _a[1], day = _a[2];
    var date = new Date(Date.UTC(year, month - 1, day));
    // Rejects dates that roll over, such as 31 February
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
        ? { day: day, month: month, year: year, weekday: date.getUTCDay() }
        : null;
}
/** "2026-08-21" -> Jumat / Dua Puluh Satu / Agustus / Dua Ribu Dua Puluh Enam / 21-08-2026 */
function spellIsoDate(value) {
    var d = parseIsoDate(value);
    if (!d)
        throw new Error("Tanggal tidak valid.");
    return {
        hari: HARI[d.weekday],
        tanggal: titleWords(terbilang(d.day)),
        bulan: BULAN[d.month - 1],
        tahun: titleWords(terbilang(d.year)),
        angka: "".concat(pad2(d.day), "-").concat(pad2(d.month), "-").concat(d.year),
        lengkap: "".concat(d.day, " ").concat(BULAN[d.month - 1], " ").concat(d.year),
        tahunAngka: String(d.year),
    };
}
/** Percentage with a comma or dot as decimal separator; null when it is not 0-100 */
function parsePercentId(value) {
    var text = value.trim();
    if (!/^\d{1,3}([.,]\d{1,3})?$/.test(text))
        return null;
    var parsed = Number(text.replace(",", "."));
    return parsed <= 100 ? parsed : null;
}
/** Mean of the moisture readings; "" until all of them are filled in */
function averagePercentId(values) {
    var parsed = values.map(parsePercentId);
    if (parsed.length === 0 || parsed.some(function (v) { return v === null; }))
        return "";
    var sum = parsed.reduce(function (a, b) { return a + b; }, 0);
    return formatNumberId(sum / parsed.length, 2);
}
// ---------------------------------------------------------------------------
// Berita Acara Rampung (Rebagging / Reproses)
// ---------------------------------------------------------------------------
var IsoDateSchema = zod_1.z.string().refine(function (v) { return parseIsoDate(v) !== null; }, "Tanggal tidak valid");
var shortText = zod_1.z.string().trim().max(200);
var optionalNumber = zod_1.z
    .string()
    .trim()
    .refine(function (v) { return v === "" || parseNumberId(v) !== null; }, "Gunakan format angka Indonesia, misalnya 4.401");
exports.BeritaAcaraRowSchema = zod_1.z.object({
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
exports.BeritaAcaraFieldsSchema = zod_1.z.object({
    nomorBa: shortText.min(1, "Nomor berita acara wajib diisi"),
    tanggal: IsoDateSchema,
    nomorMo: shortText.min(1, "Nomor MO wajib diisi"),
    komoditas: shortText.min(1, "Komoditas wajib diisi"),
    rincian: zod_1.z.array(exports.BeritaAcaraRowSchema).min(1, "Rincian minimal satu baris").max(50),
    kanwil: shortText,
    pemimpin: shortText,
    kota: shortText,
    /** Without a day, space is left to write it by hand */
    tanggalTtd: shortText,
});
exports.GenerateBeritaAcaraSchema = exports.BeritaAcaraFieldsSchema.extend({
    templateUuid: zod_1.z.string().uuid().optional(),
});
// ---------------------------------------------------------------------------
// Form Analisa Kualitas Beras, one per receiving document
// ---------------------------------------------------------------------------
/** Inspection answers; left empty they print as a choice to circle by hand */
exports.KUALITAS_CHOICES = [
    { key: "kemasanJahitan", tag: "kemasan_jahitan", label: "Kemasan baik dan terjahit sempurna", options: ["Sesuai", "Tidak"], blank: "Sesuai / Tidak" },
    { key: "hama", tag: "hama", label: "Hama/penyakit", options: ["Ya", "Tidak"], blank: "Ya/Tidak" },
    { key: "bau", tag: "bau", label: "Bau busuk/asing", options: ["Ya", "Tidak"], blank: "Ya/Tidak" },
    { key: "bahanKimia", tag: "bahan_kimia", label: "Bahan kimia", options: ["Ada", "Tidak"], blank: "Ada/Tidak" },
    { key: "dedak", tag: "dedak", label: "Dedak/katul", options: ["Ada", "Tidak"], blank: "Ada/Tidak" },
];
var optionalPercent = zod_1.z
    .string()
    .trim()
    .refine(function (v) { return v === "" || parsePercentId(v) !== null; }, "Isi persentase 0-100, misalnya 13,5");
exports.FormKualitasFieldsSchema = zod_1.z.object({
    nomor: shortText,
    tanggal: IsoDateSchema,
    lokasi: shortText,
    komoditi: zod_1.z.string().trim().min(1, "Jenis komoditi wajib diisi").max(500),
    netto: shortText,
    petugas: shortText,
    kemasanJahitan: zod_1.z.enum(["", "Sesuai", "Tidak"]),
    hama: zod_1.z.enum(["", "Ya", "Tidak"]),
    bau: zod_1.z.enum(["", "Ya", "Tidak"]),
    bahanKimia: zod_1.z.enum(["", "Ada", "Tidak"]),
    dedak: zod_1.z.enum(["", "Ada", "Tidak"]),
    kadarAir1: optionalPercent,
    kadarAir2: optionalPercent,
    kadarAir3: optionalPercent,
    butirPatah: optionalPercent,
});
exports.GenerateFormKualitasSchema = zod_1.z.object({
    templateUuid: zod_1.z.string().uuid().optional(),
    forms: zod_1.z
        .array(exports.FormKualitasFieldsSchema.extend({ documentReferenceUuid: zod_1.z.string().uuid() }))
        .min(1, "Pilih minimal satu dokumen penerimaan")
        .max(100)
        .refine(function (forms) { return !hasDuplicates(forms.map(function (f) { return f.documentReferenceUuid; })); }, "Dokumen penerimaan tidak boleh ganda"),
});
// ---------------------------------------------------------------------------
// Merging the documents of a Tagihan into one PDF
// ---------------------------------------------------------------------------
exports.TagihanMergeOrderSchema = zod_1.z
    .array(zod_1.z.object({ key: zod_1.z.string().min(1).max(100), included: zod_1.z.boolean() }))
    .max(1000);
exports.MergeTagihanDocumentsSchema = zod_1.z.object({
    items: exports.TagihanMergeOrderSchema.refine(function (items) { return items.some(function (i) { return i.included; }); }, "Pilih minimal satu dokumen"),
});
// ---------------------------------------------------------------------------
// Documents already used by a Tagihan
// ---------------------------------------------------------------------------
exports.DocumentUsageQuerySchema = zod_1.z.object({
    /** Comma-separated uuids of ERP documents and/or purchase orders */
    uuids: zod_1.z
        .string()
        .transform(function (value) { return value.split(","); })
        .pipe(zod_1.z.array(zod_1.z.string().uuid()).min(1).max(100)),
});
