import { TagihanKtpService } from '@/modules/tagihan/tagihan-ktp.service';
import { PDFDocument, PDFPage } from 'pdf-lib';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function setup(photos: Array<string | null>, opts: { receipt?: boolean; file?: any } = {}) {
  const recipients = photos.map((_, i) => ({ buruhUuid: `b${i}`, name: `BURUH ${i}` }));
  const tx = {
    $executeRaw: jest.fn(),
    tagihanFile: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn(),
      create: jest.fn().mockResolvedValue({ uuid: 'new' }),
    },
  };
  const prisma: any = {
    tagihan: {
      findFirst: jest.fn().mockResolvedValue({
        id: 7, uuid: 't7', type: 'REBAGGING', documentNumber: 'SDI/1', files: opts.file ? [opts.file] : [],
      }),
    },
    documentGenerated: {
      findFirst: jest
        .fn()
        .mockResolvedValue(opts.receipt === false ? null : { inputSnapshot: { recipients } }),
    },
    // Returned in another order than the receipt
    buruh: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          photos.map((ktpPhotoKey, i) => ({ uuid: `b${i}`, name: 'x', ktpPhotoKey })).reverse(),
        ),
    },
    $transaction: jest.fn((cb: any) => cb(tx)),
  };
  const storage: any = {
    getFileBuffer: jest.fn(async (key: string) => (key === 'bad.jpg' ? Buffer.from('not an image') : PNG)),
    uploadBuffer: jest.fn(),
    getFilePrivateUrl: jest.fn().mockResolvedValue('url'),
  };
  return { service: new TagihanKtpService(prisma, storage), prisma, storage, tx };
}

describe('TagihanKtpService', () => {
  it('lays out ten cards per page in the Tanda Terima order', async () => {
    const draw = jest.spyOn(PDFPage.prototype, 'drawImage');
    const { service, storage, prisma, tx } = setup(Array.from({ length: 11 }, (_, i) => `${i}.png`));
    await service.generate(1, 't7', 10);

    expect(storage.getFileBuffer.mock.calls.map((c: any[]) => c[0])).toEqual(
      Array.from({ length: 11 }, (_, i) => `${i}.png`),
    );
    const pdf = await PDFDocument.load(storage.uploadBuffer.mock.calls[0][0]);
    expect(pdf.getPageCount()).toBe(2);
    const at = draw.mock.calls.map((c) => c[1] as { x: number; y: number });
    // Second card is right of the first, third is below it
    expect(at[1].x).toBeGreaterThan(at[0].x);
    expect(at[1].y).toBeCloseTo(at[0].y);
    expect(at[2].x).toBeCloseTo(at[0].x);
    expect(at[2].y).toBeLessThan(at[0].y);
    // The last row stays on the page
    expect(at[9].y).toBeGreaterThan(0);
    expect(prisma.buruh.findMany.mock.calls[0][0].where.warehouseId).toBe(1);
    expect(tx.tagihanFile.create.mock.calls[0][0].data).toMatchObject({
      fileType: 'KTP_BURUH',
      fileName: 'KTP_Buruh_REBAGGING_SDI_1.pdf',
    });
    draw.mockRestore();
  });

  it('names workers without a usable photo and still makes the document', async () => {
    const { service, storage } = setup(['a.jpg', null, 'c.webp']);
    expect(await service.getState(1, 't7')).toEqual({
      hasTandaTerima: true,
      photoCount: 1,
      withoutPhoto: ['BURUH 1'],
      unsupportedPhoto: ['BURUH 2'],
      file: null,
    });
    await service.generate(1, 't7', 10);
    expect(storage.getFileBuffer).toHaveBeenCalledTimes(1);
  });

  it('is outdated once a photo changes', async () => {
    const first = setup(['a.jpg']);
    await first.service.generate(1, 't7', 10);
    const { fingerprint } = first.tx.tagihanFile.create.mock.calls[0][0].data;
    const file = { uuid: 'f', fileName: 'f', filePath: 'f', generatedAt: new Date(), fingerprint };
    expect((await setup(['a.jpg'], { file }).service.getState(1, 't7')).file?.isOutdated).toBe(false);
    expect((await setup(['b.jpg'], { file }).service.getState(1, 't7')).file?.isOutdated).toBe(true);
  });

  it('explains why it cannot be made', async () => {
    await expect(setup(['a.jpg'], { receipt: false }).service.generate(1, 't7', 10)).rejects.toThrow(
      /Buat Tanda Terima/,
    );
    await expect(setup([null]).service.generate(1, 't7', 10)).rejects.toThrow(/Belum ada foto KTP/);
    await expect(setup(['bad.jpg']).service.generate(1, 't7', 10)).rejects.toThrow(/KTP BURUH 0 tidak dapat dibaca/);
  });
});
