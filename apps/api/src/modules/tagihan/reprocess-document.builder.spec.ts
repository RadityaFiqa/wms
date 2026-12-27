import {
  GenerateFormKualitasSchema,
  averagePercentId,
  parsePercentId,
  spellIsoDate,
  toIsoDateIn,
} from '@bulog-wms/schema';
import {
  beritaAcaraDefaults,
  beritaAcaraRows,
  beritaAcaraValues,
  formKualitasDefaults,
  formKualitasValues,
  receivingDocuments,
  type ReprocessDocument,
} from '@/modules/tagihan/reprocess-document.builder';

const MO = 'MO/1727/12/2026/16001';
const doc = (
  documentNumber: string,
  pickingTypeCode: string,
  dateDone: string,
  items: Array<[string, string, number]>,
  refFax = MO,
): ReprocessDocument => ({
  documentNumber,
  pickingTypeCode,
  refFax,
  dateDone: new Date(dateDone),
  scheduledDate: null,
  items: items.map(([productName, uom, quantity]) => ({ productName, uom, quantity })),
});

const SPHP = '[B0010274Z] BERAS MEDIUM HASIL REPROSES BERASKITA MEDIUM SPHP 5 KG PSO DN';
const POLOS = '[B0010053Z] BERAS MEDIUM HASIL REPROSES POLOS 50 KG PSO DN';
const KARPLAS: [string, string, number] = ['[D0200208Z] KEMASAN KARPLAS 5 KG PSO DN', 'Lembar', 35000];
const DOCS = [
  doc('IN/2', 'incoming', '2026-12-10T05:30:00Z', [[SPHP, 'Pack 5 KG', 17000]]),
  doc('OUT/1', 'outgoing', '2026-12-08T06:24:00Z', [[POLOS, 'Pack 50 KG', 3500], KARPLAS]),
  doc('IN/1', 'incoming', '2026-12-09T10:42:00Z', [[SPHP, 'Pack 5 KG', 18000]]),
  doc('IN/3', 'incoming', '2026-12-09T10:42:00Z', [KARPLAS]),
];
const CONTEXT = {
  gudang: 'GBB Landasan Ulin',
  kanwil: '',
  pemimpin: '',
  kota: 'Banjarbaru',
  fallbackDate: new Date('2026-12-20T00:00:00Z'),
  timeZone: 'Asia/Makassar',
};

describe('Berita Acara Rampung', () => {
  it('adds up the receipts of an order and leaves packaging out', () => {
    expect(beritaAcaraRows(DOCS, 'GBB')).toEqual([
      {
        gudang: 'GBB',
        jenis: 'Beras Medium Hasil Reproses PSO DN',
        jumlahSebelum: '3.500',
        kemasanSebelum: '50',
        kuantumSebelum: '175.000',
        jumlahSetelah: '35.000',
        kemasanSetelah: '5',
        kuantumSetelah: '175.000',
      },
    ]);
  });

  it('spells the last receiving date and prints the pack size in the header', () => {
    const fields = { ...beritaAcaraDefaults(DOCS, CONTEXT), nomorBa: 'BA-1' };
    expect(fields).toMatchObject({ tanggal: '2026-12-10', nomorMo: MO, tanggalTtd: 'Desember 2026' });
    const values = beritaAcaraValues(fields, 'REPROSES');
    expect(values).toMatchObject({
      judul: 'BERITA ACARA RAMPUNG REPROSES BERAS',
      hari: 'Kamis',
      tanggal_kata: 'Sepuluh',
      bulan: 'Desember',
      tahun_kata: 'Dua Ribu Dua Puluh Enam',
      tanggal_angka: '10-12-2026',
      kemasan_sebelum: '@ 50 Kg',
      kemasan_setelah: '@ 5 Kg',
    });
    expect(values.rincian[0].jumlah_setelah).toBe('35.000');
  });

  it('puts differing pack sizes next to each row', () => {
    const other = [
      ...DOCS,
      doc('OUT/9', 'outgoing', '2026-12-08T00:00:00Z', [[POLOS, 'Pack 50 KG', 200]], 'MO/2'),
      doc('IN/9', 'incoming', '2026-12-08T00:00:00Z', [['BERAS 10 KG', 'Pack 10 KG', 1000]], 'MO/2'),
    ];
    const values = beritaAcaraValues({ ...beritaAcaraDefaults(other, CONTEXT), nomorBa: 'x' }, 'REBAGGING');
    expect(values.kemasan_sebelum).toBe('@ 50 Kg');
    expect(values.kemasan_setelah).toBe('');
    expect(values.rincian.map((r) => r.jumlah_setelah)).toEqual(['35.000\n@ 5 Kg', '1.000\n@ 10 Kg']);
  });
});

describe('Form Kualitas', () => {
  it('is needed for receipts of rice only', () => {
    expect(receivingDocuments(DOCS).map((d) => d.documentNumber)).toEqual(['IN/2', 'IN/1']);
  });

  it('never assumes inspection results', () => {
    const fields = formKualitasDefaults(DOCS[0], { ...CONTEXT, lokasi: 'L', petugas: 'P' });
    expect(fields).toMatchObject({
      tanggal: '2026-12-10',
      netto: '5 kg',
      komoditi: 'Beras Medium Hasil Reproses Beraskita Medium SPHP 5 Kg PSO DN',
      hama: '',
      kadarAir1: '',
    });
    expect(formKualitasValues(fields)).toMatchObject({
      hama: 'Ya/Tidak',
      kemasan_jahitan: 'Sesuai / Tidak',
      kadar_air_1: '',
      kadar_air_rerata: '',
      tahun: '2026',
    });
    const filled = { ...fields, hama: 'Tidak' as const, kadarAir1: '13,5', kadarAir2: '13.7', kadarAir3: '14' };
    expect(formKualitasValues(filled)).toMatchObject({
      hama: 'Tidak',
      kadar_air_2: '13,7',
      kadar_air_rerata: '13,73',
      butir_patah: '',
    });
  });

  it('validates dates, percentages and duplicates', () => {
    expect(parsePercentId('101')).toBeNull();
    expect(parsePercentId('13,5')).toBe(13.5);
    expect(averagePercentId(['13', '', '14'])).toBe('');
    expect(() => spellIsoDate('2026-02-31')).toThrow();
    expect(toIsoDateIn('2026-12-09T17:00:00Z', 'Asia/Makassar')).toBe('2026-12-10');

    const form = {
      ...formKualitasDefaults(DOCS[0], { ...CONTEXT, lokasi: '', petugas: '' }),
      documentReferenceUuid: '00000000-0000-4000-8000-000000000001',
    };
    expect(GenerateFormKualitasSchema.safeParse({ forms: [form] }).success).toBe(true);
    expect(GenerateFormKualitasSchema.safeParse({ forms: [form, form] }).success).toBe(false);
    expect(GenerateFormKualitasSchema.safeParse({ forms: [{ ...form, kadarAir1: 'x' }] }).success).toBe(false);
  });
});
