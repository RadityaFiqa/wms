import {
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { TagihanDocumentService } from '@/modules/tagihan/tagihan-document.service';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const TAGIHAN = {
  id: 7,
  uuid: uuid(700),
  warehouseId: 1,
  documentNumber: 'SDI-001',
  type: 'LOADING',
  totalAmount: 2268000,
  tagihanDate: new Date('2026-10-12T02:00:00Z'),
  warehouse: { name: 'Gudang Landasan Ulin' },
  summaries: [
    { documentType: 'OUT', uom: 'KG', quantity: 84000, costPerUnit: 27, subtotal: 2268000 },
  ],
  costComponents: [],
  excludedItems: [],
  documentReferences: [
    {
      documentReference: {
        id: 1,
        uuid: uuid(401),
        documentNumber: 'OUT/1',
        pickingTypeCode: 'outgoing',
        dateDone: new Date('2026-10-05T02:00:00Z'),
        scheduledDate: null,
        refFax: 'MO/1626/10/2026/16001',
        items: [{ id: 1, productName: 'BERAS MEDIUM', uom: 'KG', quantity: 1 }],
      },
    },
  ],
};

const TEMPLATE = (purpose: string, extra: Partial<any> = {}) => ({
  id: 3,
  uuid: uuid(300),
  code: 'TT',
  name: 'Tanda Terima',
  description: null,
  version: 2,
  categoryId: 1,
  warehouseId: 1,
  tagihanType: null,
  tagihanPurpose: purpose,
  placeholderSchema: [
    { key: 'nomor_surat' },
    { key: 'catatan' },
    { key: 'buruh' },
    { key: 'buruh.nama' },
    { key: 'buruh.penyaluran' },
  ],
  ...extra,
});

function setup(opts: { running?: boolean; buruhs?: any[]; tagihan?: any; template?: any } = {}) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    documentGenerated: {
      findFirst: jest.fn().mockResolvedValue(opts.running ? { id: 99 } : null),
    },
  };
  const prisma: any = {
    tagihan: { findFirst: jest.fn().mockResolvedValue(opts.tagihan ?? TAGIHAN) },
    buruh: {
      findMany: jest.fn().mockResolvedValue(
        opts.buruhs ?? [
          { uuid: uuid(1), name: 'AGUS HERMAN', isMandor: true },
          { uuid: uuid(2), name: 'JUHRANI', isMandor: false },
        ],
      ),
    },
    documentTemplate: {
      findMany: jest.fn().mockResolvedValue([opts.template ?? TEMPLATE('TANDA_TERIMA')]),
    },
    documentGenerated: {
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      update: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn((cb: any) => cb(tx)),
  };
  const documentGeneration: any = {
    createGenerationRecord: jest
      .fn()
      .mockResolvedValue({ id: 50, uuid: uuid(50), status: 'PROCESSING' }),
    enqueueGeneration: jest.fn().mockResolvedValue(undefined),
  };
  const service = new TagihanDocumentService(prisma, {} as any, documentGeneration);
  return { service, prisma, tx, documentGeneration };
}

const ttBody = (amounts: [number, number]) => ({
  recipients: [
    { buruhUuid: uuid(1), amount: amounts[0] },
    { buruhUuid: uuid(2), amount: amounts[1] },
  ],
  remainderBuruhUuid: uuid(1),
  values: {},
});

describe('TagihanDocumentService.generateTandaTerima', () => {
  it('enqueues with per-row values, totals and the mandor', async () => {
    const { service, documentGeneration, tx } = setup();
    const result = await service.generateTandaTerima(
      1,
      TAGIHAN.uuid,
      ttBody([1134000, 1134000]),
      10,
      'Asia/Makassar',
    );

    expect(result).toEqual({ uuid: uuid(50), status: 'PROCESSING' });
    expect(tx.$executeRaw).toHaveBeenCalled();
    const job = documentGeneration.enqueueGeneration.mock.calls[0][0];
    expect(job.placeholder.buruh).toEqual([
      { no: 1, nama: 'AGUS HERMAN', penyaluran: '1.134.000', diterima: '1.134.000', ganjil: true },
      { no: 2, nama: 'JUHRANI', penyaluran: '1.134.000', diterima: '1.134.000', ganjil: false },
    ]);
    expect(job.placeholder.total_upah).toBe('2.268.000');
    expect(job.placeholder.tonase).toBe('84.000');
    expect(job.placeholder.upah_per_kg).toBe('27');
    expect(job.placeholder.mandor).toBe('AGUS HERMAN');
    expect(job.tagihanAttachment).toMatchObject({ tagihanId: 7, fileType: 'TANDA_TERIMA' });
  });

  it('lists rows in the Buruh Management order, not the submitted order', async () => {
    const { service, prisma, documentGeneration } = setup({
      buruhs: [
        { uuid: uuid(2), name: 'JUHRANI', isMandor: false },
        { uuid: uuid(1), name: 'AGUS HERMAN', isMandor: true },
      ],
    });
    await service.generateTandaTerima(1, TAGIHAN.uuid, ttBody([1134100, 1133900]), 10, 'UTC');

    expect(prisma.buruh.findMany.mock.calls[0][0].orderBy).toEqual([
      { sortOrder: 'asc' },
      { name: 'asc' },
      { id: 'asc' },
    ]);
    const job = documentGeneration.enqueueGeneration.mock.calls[0][0];
    expect(job.placeholder.buruh.map((r: any) => [r.no, r.nama, r.penyaluran])).toEqual([
      [1, 'JUHRANI', '1.133.900'],
      [2, 'AGUS HERMAN', '1.134.100'],
    ]);
  });

  it('rejects allocations that do not sum to the Tagihan total', async () => {
    const { service, documentGeneration } = setup();
    await expect(
      service.generateTandaTerima(1, TAGIHAN.uuid, ttBody([1134000, 1133900]), 10, 'UTC'),
    ).rejects.toThrow(/selisih Rp -100/);
    expect(documentGeneration.createGenerationRecord).not.toHaveBeenCalled();
  });

  it('rejects buruh that are not active in this warehouse', async () => {
    const { service } = setup({ buruhs: [{ uuid: uuid(1), name: 'AGUS HERMAN', isMandor: true }] });
    await expect(
      service.generateTandaTerima(1, TAGIHAN.uuid, ttBody([1134000, 1134000]), 10, 'UTC'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a Tagihan with a zero total', async () => {
    const { service } = setup({ tagihan: { ...TAGIHAN, totalAmount: 0 } });
    await expect(
      service.generateTandaTerima(1, TAGIHAN.uuid, ttBody([0, 0]), 10, 'UTC'),
    ).rejects.toThrow(/Rp 0/);
  });

  it('blocks a concurrent generation for the same Tagihan and purpose', async () => {
    const { service, documentGeneration } = setup({ running: true });
    await expect(
      service.generateTandaTerima(1, TAGIHAN.uuid, ttBody([1134000, 1134000]), 10, 'UTC'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(documentGeneration.createGenerationRecord).not.toHaveBeenCalled();
  });

  it('marks the record FAILED when enqueueing fails', async () => {
    const { service, prisma, documentGeneration } = setup();
    documentGeneration.enqueueGeneration.mockRejectedValue(new Error('redis down'));
    await expect(
      service.generateTandaTerima(1, TAGIHAN.uuid, ttBody([1134000, 1134000]), 10, 'UTC'),
    ).rejects.toThrow('redis down');
    expect(prisma.documentGenerated.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) }),
    );
  });
});

const REPROSES = {
  ...TAGIHAN,
  type: 'REPROSES',
  totalAmount: 4000000,
  summaries: [
    { documentType: 'IN', uom: 'KG', quantity: 49500, costPerUnit: 0, subtotal: 0 },
    { documentType: 'OUT', uom: 'KG', quantity: 50000, costPerUnit: 80, subtotal: 4000000 },
  ],
};
const SPLIT = {
  ...REPROSES,
  costComponents: [
    { id: 21, uuid: uuid(21), name: 'Unloading', quantity: 50000, costPerUnit: 20, subtotal: 1000000 },
    { id: 22, uuid: uuid(22), name: 'Reproses', quantity: 50000, costPerUnit: 60, subtotal: 3000000 },
  ],
};

describe('TagihanDocumentService Rebagging/Reproses', () => {
  it('uses the OUT quantity and leaves excluded items out of komoditas', async () => {
    const { service } = setup({
      tagihan: {
        ...REPROSES,
        summaries: [
          ...REPROSES.summaries,
          { documentType: 'OUT', uom: 'LEMBAR', quantity: 1000, costPerUnit: 0, subtotal: 0 },
        ],
        excludedItems: [{ documentReferenceItemId: 2 }],
        documentReferences: [
          {
            documentReference: {
              dateDone: null,
              scheduledDate: null,
              refFax: null,
              items: [
                { id: 1, productName: 'BERAS MEDIUM', uom: 'KG' },
                { id: 2, productName: 'KARPLAS', uom: 'KG' },
              ],
            },
          },
        ],
      },
    });
    const { values, editableKeys } = await service.prefill(1, REPROSES.uuid, 'SURAT_PERMOHONAN', 'UTC');
    expect(values).toMatchObject({ kuantum: '50.000', biaya: '80', komoditas: 'BERAS MEDIUM' });
    expect(editableKeys).toContain('kuantum');
  });

  it('keeps the amount and recomputes the rate for an edited quantity', async () => {
    const { service, documentGeneration } = setup({
      tagihan: REPROSES,
      template: TEMPLATE('SURAT_PERMOHONAN'),
    });
    await service.generateSuratPermohonan(
      1,
      REPROSES.uuid,
      {
        templateUuid: uuid(300),
        values: { nomor_surat: '1', kuantum: '40.000' },
        rincianKuantum: ['49.500', '25.000'],
      },
      10,
      'UTC',
    );
    const { placeholder } = documentGeneration.enqueueGeneration.mock.calls[0][0];
    expect(placeholder).toMatchObject({ kuantum: '40.000', biaya: '100', total: '4.000.000' });
    expect(placeholder.rincian[0].biaya).toBe('0');
    expect(placeholder.rincian[1]).toMatchObject({ kuantum: '25.000', biaya: '160', jumlah: '4.000.000' });
  });

  it.each(['0', '49500.5', 'abc', ''])('rejects quantity "%s"', async (kuantum) => {
    const { service } = setup({ tagihan: REPROSES, template: TEMPLATE('SURAT_PERMOHONAN') });
    await expect(
      service.generateSuratPermohonan(
        1,
        REPROSES.uuid,
        { templateUuid: uuid(300), values: { nomor_surat: '1', kuantum } },
        10,
        'UTC',
      ),
    ).rejects.toThrow(/Kuantum harus/);
  });

  const splitBody = () => ({
    recipients: [
      { buruhUuid: uuid(1), amount: 2500000, componentAmounts: [500000, 2000000] },
      { buruhUuid: uuid(2), amount: 1500000, componentAmounts: [500000, 1000000] },
    ],
    remainderBuruhUuid: uuid(1),
    componentUuids: [uuid(21), uuid(22)],
    values: {},
  });

  it('makes one Tanda Terima with a column per cost component', async () => {
    const { service, documentGeneration } = setup({ tagihan: SPLIT });
    await service.generateTandaTerima(
      1,
      SPLIT.uuid,
      { ...splitBody(), componentKuantum: ['50.000', '40.000'] },
      10,
      'UTC',
    );
    expect(documentGeneration.enqueueGeneration).toHaveBeenCalledTimes(1);
    const job = documentGeneration.enqueueGeneration.mock.calls[0][0];
    expect(job.costColumns).toEqual(['Unloading', 'Reproses']);
    expect(job.placeholder).toMatchObject({
      total_upah: '4.000.000',
      total_upah_1: '1.000.000',
      total_penyaluran_2: '3.000.000',
      upah_per_kg_1: '20',
      tonase_2: '40.000',
      upah_per_kg_2: '75',
    });
    expect(job.placeholder.buruh[0]).toMatchObject({
      penyaluran_1: '500.000',
      penyaluran_2: '2.000.000',
      diterima: '2.500.000',
    });
  });

  it('rejects a stale split and shares that do not add up', async () => {
    const run = (body: any, template?: any) =>
      setup({ tagihan: SPLIT, template }).service.generateTandaTerima(1, SPLIT.uuid, body, 10, 'UTC');
    await expect(run(ttBody([2000000, 2000000]))).rejects.toThrow(/sudah berubah/);

    const uneven = splitBody();
    uneven.recipients[0].componentAmounts = [600000, 1900000];
    await expect(run(uneven)).rejects.toThrow(/Pembagian Unloading/);

    const mismatch = splitBody();
    mismatch.recipients[0].componentAmounts = [500000, 1000000];
    await expect(run(mismatch)).rejects.toThrow(/Rincian upah/);

    const template = TEMPLATE('TANDA_TERIMA', { placeholderSchema: [{ key: 'buruh.nama' }] });
    await expect(run(splitBody(), template)).rejects.toThrow(/penyaluran/);
  });
});

describe('TagihanDocumentService.generateSuratPermohonan', () => {
  it('keeps derived values locked and accepts editable and custom keys', async () => {
    const { service, documentGeneration } = setup({ template: TEMPLATE('SURAT_PERMOHONAN') });
    await service.generateSuratPermohonan(
      1,
      TAGIHAN.uuid,
      {
        templateUuid: uuid(300),
        values: {
          nomor_surat: ' 045/BLG/X/2026 ',
          periode: 'Oktober 2026 (revisi)',
          total: '1',
          kuantum: '1',
          terbilang: 'nol',
          catatan: 'Mohon segera diproses',
          tidak_ada: 'ignored',
        },
      },
      10,
      'Asia/Makassar',
    );

    const job = documentGeneration.enqueueGeneration.mock.calls[0][0];
    expect(job.placeholder.nomor_surat).toBe('045/BLG/X/2026');
    expect(job.placeholder.periode).toBe('Oktober 2026 (revisi)');
    expect(job.placeholder.total).toBe('2.268.000');
    // Quantity is editable for Rebagging/Reproses only
    expect(job.placeholder.kuantum).toBe('84.000');
    expect(job.placeholder.terbilang).toBe('Dua Juta Dua Ratus Enam Puluh Delapan Ribu Rupiah');
    expect(job.placeholder.catatan).toBe('Mohon segera diproses');
    expect(job.placeholder.tidak_ada).toBeUndefined();
    expect(documentGeneration.createGenerationRecord.mock.calls[0][1].documentNumber).toBe(
      '045/BLG/X/2026',
    );
  });

  it('fills an existing upper-case template through aliases', async () => {
    const legacy = TEMPLATE('SURAT_PERMOHONAN', {
      placeholderSchema: ['SDIP', 'TANGGAL', 'MO', 'KUANTUM', 'NOMINAL', 'TERBILANG', 'TUJUAN'].map((key) => ({ key })),
    });
    const { service, documentGeneration } = setup({ template: legacy });
    await service.generateSuratPermohonan(
      1,
      TAGIHAN.uuid,
      {
        templateUuid: uuid(300),
        values: { nomor_surat: '045/X/2026', TANGGAL: '20 Oktober 2026', NOMINAL: '1', TUJUAN: 'Kanwil' },
      },
      10,
      'Asia/Makassar',
    );

    const job = documentGeneration.enqueueGeneration.mock.calls[0][0];
    expect(job.placeholder).toMatchObject({
      SDIP: 'SDI-001',
      MO: 'MO/1626/10/2026/16001',
      KUANTUM: '84.000',
      // TANGGAL is editable (tanggal_surat); NOMINAL is derived (total) and stays locked
      TANGGAL: '20 Oktober 2026',
      NOMINAL: '2.268.000',
      TERBILANG: 'Dua Juta Dua Ratus Enam Puluh Delapan Ribu Rupiah',
      TUJUAN: 'Kanwil',
    });
  });

  it('rejects a template that is not available for this Tagihan', async () => {
    const { service } = setup({ template: TEMPLATE('SURAT_PERMOHONAN') });
    await expect(
      service.generateSuratPermohonan(
        1,
        TAGIHAN.uuid,
        { templateUuid: uuid(301), values: { nomor_surat: '1' } },
        10,
        'UTC',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Rebagging/Reproses documents', () => {
  const REBAGGING = {
    ...TAGIHAN,
    type: 'REBAGGING',
    warehouse: { name: 'GUDANG UJI', address: 'Jl. Uji' },
    documentReferences: [1, 2].map((n) => ({
      documentReference: {
        id: n,
        uuid: uuid(400 + n),
        documentNumber: `IN/${n}`,
        pickingTypeCode: 'incoming',
        dateDone: new Date('2026-12-10T02:00:00Z'),
        scheduledDate: null,
        refFax: 'MO/1',
        items: [{ id: n, productName: 'BERAS 5 KG', uom: 'Pack 5 KG', quantity: 100 }],
      },
    })),
  };
  const template = (purpose: string) => TEMPLATE(purpose, { placeholderSchema: [{ key: 'tambahan' }] });

  it('starts one Form Kualitas per receiving document', async () => {
    const { service, documentGeneration, prisma, tx } = setup({
      tagihan: REBAGGING,
      template: template('FORM_KUALITAS'),
    });
    prisma.documentGenerated.findMany = jest.fn().mockResolvedValue([]);
    const prefill = await service.prefill(1, REBAGGING.uuid, 'FORM_KUALITAS', 'UTC');
    expect(prefill.forms!.map((f) => f.documentNumber)).toEqual(['IN/1', 'IN/2']);

    // The second document is still being generated
    tx.documentGenerated.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 9 });
    const forms = prefill.forms!.map((f) => ({ ...f.fields, documentReferenceUuid: f.documentReferenceUuid }));
    const result = await service.generateFormKualitas(1, REBAGGING.uuid, { forms }, 10);
    expect(result).toMatchObject({ started: 1, failed: [{ documentNumber: 'IN/2' }] });
    expect(tx.documentGenerated.findFirst.mock.calls[0][0].where.documentReferenceId).toBe(1);
    expect(documentGeneration.createGenerationRecord.mock.calls[0][1].tagihan.documentReferenceId).toBe(1);
    const job = documentGeneration.enqueueGeneration.mock.calls[0][0];
    expect(job.placeholder).toMatchObject({ netto: '5 kg', tambahan: '' });
    expect(job.tagihanAttachment.fileBaseName).toBe('Form_Kualitas_REBAGGING_SDI-001_IN/1');

    await expect(
      service.generateFormKualitas(
        1,
        REBAGGING.uuid,
        { forms: [{ ...forms[0], documentReferenceUuid: uuid(999) }] },
        10,
      ),
    ).rejects.toThrow(/tidak lagi terkait/);
  });

  it('makes the Berita Acara and refuses other Tagihan types', async () => {
    const { service, documentGeneration } = setup({
      tagihan: REBAGGING,
      template: template('BERITA_ACARA_RAMPUNG'),
    });
    const { beritaAcara } = await service.prefill(1, REBAGGING.uuid, 'BERITA_ACARA_RAMPUNG', 'UTC');
    await service.generateBeritaAcara(1, REBAGGING.uuid, { ...beritaAcara!, nomorBa: 'BA-1' }, 10);
    expect(documentGeneration.enqueueGeneration.mock.calls[0][0].placeholder).toMatchObject({
      nomor_ba: 'BA-1',
      rincian: [expect.objectContaining({ gudang: 'Gudang Uji', kuantum_setelah: '1.000' })],
    });
    await expect(setup().service.prefill(1, TAGIHAN.uuid, 'BERITA_ACARA_RAMPUNG', 'UTC')).rejects.toThrow(
      /Rebagging dan Reproses/,
    );
  });
});
