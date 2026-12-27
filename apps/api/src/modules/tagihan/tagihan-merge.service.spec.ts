import { PDFDocument } from 'pdf-lib';
import { TagihanMergeService } from '@/modules/tagihan/tagihan-merge.service';
import { applyMergeOrder, imageToPdf, jpegRotation } from '@/modules/tagihan/tagihan-merge.utils';

const at = (day: number) => new Date(Date.UTC(2026, 11, day));
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Page widths identify where each merged page came from */
async function pdf(...widths: number[]) {
  const doc = await PDFDocument.create();
  widths.forEach((w) => doc.addPage([w, 500]));
  return Buffer.from(await doc.save());
}

const ref = (id: number, pickingTypeCode: string) => ({
  documentReference: {
    id,
    uuid: `u${id}`,
    documentNumber: `${pickingTypeCode === 'incoming' ? 'IN' : 'OUT'}/${id}`,
    pickingTypeCode,
    refFax: null,
    dateDone: null,
    scheduledDate: null,
    items: [{ id, productName: 'BERAS', uom: 'Pack 5 KG', quantity: 1 }],
  },
});
const file = (uuid: string, fileType: string, mimeType: string, extra = {}) => ({
  uuid, fileType, mimeType, fileName: uuid, filePath: uuid, uploadedAt: at(2), generatedAt: at(2), parts: null, ...extra,
});
const generated = (purpose: string, key: string, documentReferenceId: number | null = null) => ({
  tagihanPurpose: purpose, pdfObjectKey: key, documentReferenceId, documentNumber: key, generatedAt: at(3),
});

async function setup(overrides: any = {}) {
  const tagihan = {
    id: 7,
    uuid: 't7',
    type: 'REBAGGING',
    documentNumber: 'SDI-21/16200',
    mergeOrder: null,
    excludedItems: [],
    documentReferences: [ref(1, 'incoming'), ref(2, 'outgoing'), ref(3, 'incoming')],
    files: [
      file('odoo', 'ODOO_REPORT_PDF', 'application/pdf', {
        parts: [
          { documentReferenceId: 1, pageCount: 2 },
          { documentReferenceId: 2, pageCount: 1 },
          { documentReferenceId: 3, pageCount: 1 },
        ],
      }),
      file('foto', 'MANUAL', 'image/png'),
      file('ktp', 'KTP_BURUH', 'application/pdf'),
      file('data.xlsx', 'MANUAL', 'application/vnd.ms-excel'),
      file('surat-copy', 'SURAT_PERMOHONAN', 'application/pdf'),
    ],
    generatedDocuments: [
      generated('SURAT_PERMOHONAN', 'surat'),
      generated('SURAT_PERMOHONAN', 'surat-lama'),
      generated('BERITA_ACARA_RAMPUNG', 'ba'),
      generated('FORM_KUALITAS', 'form1', 1),
      generated('FORM_KUALITAS', 'form3', 3),
      generated('TANDA_TERIMA', 'tt'),
    ],
    ...overrides,
  };
  const objects: Record<string, Buffer> = {
    odoo: await pdf(111, 112, 120, 130),
    foto: PNG,
    surat: await pdf(200),
    ba: await pdf(210),
    form1: await pdf(311),
    form3: await pdf(313),
    tt: await pdf(400),
    broken: Buffer.from('not a pdf'),
  };
  const tx = {
    $executeRaw: jest.fn(),
    tagihanFile: {
      findMany: jest.fn().mockResolvedValue([{ id: 5, filePath: 'old-merge' }]),
      deleteMany: jest.fn(),
      create: jest.fn().mockResolvedValue({ uuid: 'new' }),
    },
    tagihan: { update: jest.fn() },
  };
  const prisma: any = {
    tagihan: { findFirst: jest.fn().mockResolvedValue(tagihan) },
    $transaction: jest.fn((cb: any) => cb(tx)),
  };
  const storage: any = {
    getFileBuffer: jest.fn(async (key: string) => objects[key]),
    uploadBuffer: jest.fn(),
    deleteFileByKey: jest.fn().mockResolvedValue(undefined),
    getFilePrivateUrl: jest.fn().mockResolvedValue('url'),
  };
  return { service: new TagihanMergeService(prisma, storage), tx, storage, prisma };
}

const DEFAULT_KEYS = [
  'doc:SURAT_PERMOHONAN',
  'doc:BERITA_ACARA_RAMPUNG',
  'odoo:u2',
  'odoo:u1',
  'form:u1',
  'odoo:u3',
  'form:u3',
  'doc:TANDA_TERIMA',
  'report:KTP_BURUH',
  'file:foto',
];

describe('TagihanMergeService', () => {
  it('pairs every receiving report with its form in the default order', async () => {
    const { service, prisma } = await setup();
    const state = await service.getState(1, 't7');
    expect(prisma.tagihan.findFirst.mock.calls[0][0].where).toEqual({ uuid: 't7', warehouseId: 1 });
    expect(state.items.map((i) => i.key)).toEqual(DEFAULT_KEYS);
    expect(state.items.every((i) => i.included)).toBe(true);
    expect(state.missing).toEqual([]);
    expect(state.unsupported).toEqual(['data.xlsx']);
    expect(state.merged).toBeNull();
  });

  it('lists what is missing and keeps an old report in one piece', async () => {
    const { service } = await setup({
      files: [file('odoo', 'ODOO_REPORT_PDF', 'application/pdf'), file('m', 'MERGED_PDF', 'application/pdf')],
      generatedDocuments: [generated('SURAT_PERMOHONAN', 'surat'), generated('FORM_KUALITAS', 'form1', 1)],
    });
    const state = await service.getState(1, 't7');
    expect(state.items.map((i) => i.key)).toEqual(['doc:SURAT_PERMOHONAN', 'report:ODOO_REPORT_PDF', 'form:u1']);
    expect(state.missing).toEqual([
      'Berita Acara Rampung',
      'Form Analisa Kualitas Beras IN/3',
      'Tanda Terima Upah Buruh',
      'KTP Buruh',
    ]);
    // Made on day 2, the letter on day 3
    expect(state.merged?.isOutdated).toBe(true);
  });

  it('merges the chosen pages in the chosen order and replaces the old result', async () => {
    const { service, tx, storage } = await setup();
    const items = ['doc:TANDA_TERIMA', 'odoo:u1', 'form:u1', 'odoo:u3', 'file:foto']
      .map((key) => ({ key, included: true }))
      .concat({ key: 'doc:SURAT_PERMOHONAN', included: false });
    const result = await service.merge(1, 't7', { items }, 10);

    expect(result).toMatchObject({ uuid: 'new', pageCount: 6, fileName: 'Berkas_Tagihan_REBAGGING_SDI-21_16200.pdf' });
    const merged = await PDFDocument.load(storage.uploadBuffer.mock.calls[0][0]);
    expect(merged.getPages().slice(0, 5).map((p) => p.getWidth())).toEqual([400, 111, 112, 311, 130]);
    expect(tx.tagihan.update.mock.calls[0][0].data.mergeOrder).toEqual(items);
    expect(tx.tagihanFile.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [5] } } });
    expect(storage.deleteFileByKey).toHaveBeenCalledWith('old-merge');
    // The report file is read once for both parts
    expect(storage.getFileBuffer.mock.calls.filter((c: any[]) => c[0] === 'odoo')).toHaveLength(1);
  });

  it('rejects unknown entries and names an unreadable file', async () => {
    const { service, storage } = await setup({ files: [file('broken', 'MANUAL', 'application/pdf')] });
    await expect(
      service.merge(1, 't7', { items: [{ key: 'file:lain', included: true }] }, 10),
    ).rejects.toThrow(/sudah berubah/);
    await expect(
      service.merge(1, 't7', { items: [{ key: 'file:broken', included: true }] }, 10),
    ).rejects.toThrow(/"broken" tidak dapat dibaca/);
    expect(storage.uploadBuffer).not.toHaveBeenCalled();
  });
});

describe('merge helpers', () => {
  it('puts new documents after their default neighbour', () => {
    const defaults = ['a', 'b', 'c', 'd'].map((key) => ({ key }));
    const saved = [
      { key: 'd', included: true },
      { key: 'gone', included: true },
      { key: 'b', included: false },
      { key: 'a', included: true },
    ];
    expect(applyMergeOrder(defaults, saved)).toEqual([
      { key: 'd', included: true },
      { key: 'b', included: false },
      { key: 'c', included: true },
      { key: 'a', included: true },
    ]);
  });

  it('reads the photo orientation', async () => {
    const exif = (orientation: number) => {
      const tiff = Buffer.alloc(26);
      tiff.write('MM', 0, 'latin1');
      tiff.writeUInt16BE(42, 2);
      tiff.writeUInt32BE(8, 4);
      tiff.writeUInt16BE(1, 8);
      tiff.writeUInt16BE(0x0112, 10);
      tiff.writeUInt16BE(3, 12);
      tiff.writeUInt32BE(1, 14);
      tiff.writeUInt16BE(orientation, 18);
      const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
      const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, body.length + 2]);
      return Buffer.concat([head, body]);
    };
    expect([1, 3, 6, 8].map((o) => jpegRotation(exif(o)))).toEqual([0, 180, 90, 270]);
    expect(jpegRotation(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBe(0);
    expect((await imageToPdf(PNG)).getPageCount()).toBe(1);
  });
});
