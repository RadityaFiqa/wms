import {
  KUALITAS_CHOICES,
  averagePercentId,
  formatBulanTahunId,
  formatNumberId,
  getSecondaryQty,
  getSecondaryUnit,
  parseNumberId,
  parsePercentId,
  spellIsoDate,
  toIsoDateIn,
  type BeritaAcaraFields,
  type BeritaAcaraRow,
  type FormKualitasFields,
} from '@bulog-wms/schema';

/** Berita Acara Rampung and Form Kualitas values for Rebagging/Reproses */

interface ReprocessItem {
  productName: string;
  uom: string;
  quantity: number;
}

export interface ReprocessDocument {
  documentNumber: string;
  pickingTypeCode: string;
  refFax: string | null;
  dateDone: Date | null;
  scheduledDate: Date | null;
  items: ReprocessItem[];
}

const ACRONYMS = ['PSO', 'DN', 'LN', 'SPHP', 'GBB', 'CBP'];

/** "[B001] BERAS MEDIUM PSO DN" -> "Beras Medium PSO DN" */
export function productTitle(name: string): string {
  return name
    .replace(/^\[[^\]]*\]\s*/, '')
    .trim()
    .split(/\s+/)
    .map((w) =>
      ACRONYMS.includes(w.toUpperCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1).toLowerCase(),
    )
    .join(' ');
}

/** The kind of rice, without its packaging ("Polos 50 Kg") */
const productKind = (name: string) =>
  productTitle(name)
    .replace(/\bPolos\b/gi, '')
    .replace(/\b\d+([.,]\d+)?\s*Kg\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Packaging such as karplas is counted in sheets, not Kg */
const isRice = (item: ReprocessItem) => getSecondaryUnit(item.uom) === 'Kg';

/** Pack size in Kg; null for loose quantities */
const packSize = (uom: string) => (/\d/.test(uom) ? getSecondaryQty(1, uom) : null);

const unique = (values: string[]) => Array.from(new Set(values.filter(Boolean)));

/** Receiving documents that need a Form Kualitas */
export function receivingDocuments<T extends ReprocessDocument>(documents: T[]): T[] {
  return documents.filter((d) => d.pickingTypeCode === 'incoming' && d.items.some(isRice));
}

export function manufacturingOrders(documents: ReprocessDocument[]): string[] {
  return unique(documents.map((d) => d.refFax?.trim() ?? '').filter((r) => /^MO\//i.test(r)));
}

function totals(documents: ReprocessDocument[], direction: string) {
  const byProduct = new Map<string, { name: string; pack: number | null; count: number; kg: number }>();
  for (const doc of documents) {
    if (doc.pickingTypeCode !== direction) continue;
    for (const item of doc.items.filter(isRice)) {
      const key = `${item.productName}|${item.uom}`;
      const row = byProduct.get(key) ?? { name: item.productName, pack: packSize(item.uom), count: 0, kg: 0 };
      row.count += item.quantity;
      row.kg += getSecondaryQty(item.quantity, item.uom);
      byProduct.set(key, row);
    }
  }
  return Array.from(byProduct.values());
}

/** One row per input/result pair of every manufacturing order */
export function beritaAcaraRows(documents: ReprocessDocument[], gudang: string): BeritaAcaraRow[] {
  const byOrder = new Map<string, ReprocessDocument[]>();
  for (const doc of documents) {
    const key = doc.refFax?.trim() ?? '';
    byOrder.set(key, [...(byOrder.get(key) ?? []), doc]);
  }

  const side = (total?: { pack: number | null; count: number; kg: number }) => ({
    jumlah: total?.pack ? formatNumberId(total.count, 2) : '',
    kemasan: total?.pack ? formatNumberId(total.pack, 2) : '',
    kuantum: total ? formatNumberId(total.kg, 2) : '',
  });

  return Array.from(byOrder.values()).flatMap((docs) => {
    const before = totals(docs, 'outgoing');
    const after = totals(docs, 'incoming');
    return Array.from({ length: Math.max(before.length, after.length) }, (_, i) => {
      const from = side(before[i]);
      const to = side(after[i]);
      return {
        gudang,
        jenis: productKind((before[i] ?? after[i]).name),
        jumlahSebelum: from.jumlah,
        kemasanSebelum: from.kemasan,
        kuantumSebelum: from.kuantum,
        jumlahSetelah: to.jumlah,
        kemasanSetelah: to.kemasan,
        kuantumSetelah: to.kuantum,
      };
    });
  });
}

const documentDate = (doc: ReprocessDocument) => doc.dateDone ?? doc.scheduledDate;

export function beritaAcaraDefaults(
  documents: ReprocessDocument[],
  context: {
    gudang: string;
    kanwil: string;
    pemimpin: string;
    kota: string;
    fallbackDate: Date;
    timeZone: string;
  },
): BeritaAcaraFields {
  const rincian = beritaAcaraRows(documents, context.gudang);
  // Finished when the last result was received
  const received = documents.filter((d) => d.pickingTypeCode === 'incoming');
  const finished = (received.length ? received : documents)
    .map(documentDate)
    .filter((d): d is Date => !!d)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const date = finished ?? context.fallbackDate;

  return {
    nomorBa: '',
    tanggal: toIsoDateIn(date, context.timeZone),
    nomorMo: manufacturingOrders(documents).join(', '),
    komoditas: unique(rincian.map((r) => r.jenis)).join(', '),
    rincian,
    kanwil: context.kanwil,
    pemimpin: context.pemimpin,
    kota: context.kota,
    tanggalTtd: formatBulanTahunId(date, context.timeZone),
  };
}

/** Template values for the Berita Acara */
export function beritaAcaraValues(fields: BeritaAcaraFields, tagihanType: string) {
  const kegiatan = tagihanType === 'REBAGGING' ? 'Rebagging' : 'Reproses';
  const date = spellIsoDate(fields.tanggal);
  const number = (v: string) => (v ? formatNumberId(parseNumberId(v) ?? 0, 2) : '');

  // One pack size goes in the table header; different sizes go with each row
  const packs = (key: 'kemasanSebelum' | 'kemasanSetelah') => unique(fields.rincian.map((r) => number(r[key])));
  const before = packs('kemasanSebelum');
  const after = packs('kemasanSetelah');
  const count = (value: string, pack: string, sizes: string[]) =>
    sizes.length > 1 && value && pack ? `${number(value)}\n@ ${number(pack)} Kg` : number(value);

  return {
    judul: `BERITA ACARA RAMPUNG ${kegiatan.toUpperCase()} BERAS`,
    nomor_ba: fields.nomorBa,
    kegiatan,
    hari: date.hari,
    tanggal_kata: date.tanggal,
    bulan: date.bulan,
    tahun_kata: date.tahun,
    tanggal_angka: date.angka,
    nomor_mo: fields.nomorMo,
    kemasan_sebelum: before.length === 1 ? `@ ${before[0]} Kg` : '',
    kemasan_setelah: after.length === 1 ? `@ ${after[0]} Kg` : '',
    komoditas: fields.komoditas,
    rincian: fields.rincian.map((r, i) => ({
      no: i + 1,
      gudang: r.gudang,
      jenis: r.jenis,
      jumlah_sebelum: count(r.jumlahSebelum, r.kemasanSebelum, before),
      kuantum_sebelum: number(r.kuantumSebelum),
      jumlah_setelah: count(r.jumlahSetelah, r.kemasanSetelah, after),
      kuantum_setelah: number(r.kuantumSetelah),
    })),
    kanwil: fields.kanwil,
    pemimpin: fields.pemimpin,
    kota: fields.kota,
    // Room to write the day by hand
    tanggal_ttd: /^\d/.test(fields.tanggalTtd) ? fields.tanggalTtd : `${'\u00a0'.repeat(6)}${fields.tanggalTtd}`,
  };
}

export function formKualitasDefaults(
  doc: ReprocessDocument,
  context: { lokasi: string; petugas: string; fallbackDate: Date; timeZone: string },
): FormKualitasFields {
  const rice = doc.items.filter(isRice);
  const packs = unique(rice.map((i) => String(packSize(i.uom) ?? '')));
  return {
    nomor: '',
    tanggal: toIsoDateIn(documentDate(doc) ?? context.fallbackDate, context.timeZone),
    lokasi: context.lokasi,
    komoditi: unique(rice.map((i) => productTitle(i.productName))).join(', '),
    netto: packs.length === 1 ? `${formatNumberId(Number(packs[0]), 2)} kg` : '',
    petugas: context.petugas,
    // Inspection results are never assumed
    kemasanJahitan: '',
    hama: '',
    bau: '',
    bahanKimia: '',
    dedak: '',
    kadarAir1: '',
    kadarAir2: '',
    kadarAir3: '',
    butirPatah: '',
  };
}

/** Template values for one Form Kualitas; empty answers stay open for handwriting */
export function formKualitasValues(fields: FormKualitasFields) {
  const date = spellIsoDate(fields.tanggal);
  const percent = (v: string) => (v ? formatNumberId(parsePercentId(v) ?? 0, 3) : '');
  return {
    nomor: fields.nomor,
    tahun: date.tahunAngka,
    tanggal: date.lengkap,
    lokasi: fields.lokasi,
    komoditi: fields.komoditi,
    netto: fields.netto,
    petugas: fields.petugas,
    ...Object.fromEntries(KUALITAS_CHOICES.map((c) => [c.tag, fields[c.key] || c.blank])),
    kadar_air_1: percent(fields.kadarAir1),
    kadar_air_2: percent(fields.kadarAir2),
    kadar_air_3: percent(fields.kadarAir3),
    kadar_air_rerata: averagePercentId([fields.kadarAir1, fields.kadarAir2, fields.kadarAir3]),
    butir_patah: percent(fields.butirPatah),
  };
}
