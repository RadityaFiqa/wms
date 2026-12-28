import { NotFoundException } from '@nestjs/common';
import { StackCardService } from './stack-card.service';

const UUID_A = '3945441d-2db3-4377-a183-32330f5cf783';
const UUID_B = 'b1ce34ae-0789-4eec-9c1b-7e880fb814cc';

function setup(prisma: any, frontendUrl = 'https://wms.example/') {
  return new StackCardService(prisma, { get: () => frontendUrl } as any);
}

describe('StackCardService QR', () => {
  it('encodes the location uuid, once per tumpukan', async () => {
    const count = jest.fn().mockResolvedValue(2);
    const result = await setup({ location: { count } }).generateQrCodes(7, [
      UUID_A,
      UUID_B,
      UUID_A,
    ]);
    expect(count).toHaveBeenCalledWith({
      where: { warehouseId: 7, uuid: { in: [UUID_A, UUID_B] } },
    });
    expect(result.map((r) => r.url)).toEqual([
      `https://wms.example/kartu-tumpukan?id=${UUID_A}`,
      `https://wms.example/kartu-tumpukan?id=${UUID_B}`,
    ]);
    expect(result[0].qrDataUrl).toMatch(/^data:image\/svg\+xml;base64,/);
  });

  it('rejects a tumpukan of another warehouse', async () => {
    const service = setup({ location: { count: async () => 1 } });
    await expect(
      service.generateQrCodes(7, [UUID_A, UUID_B]),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('groups quants per tumpukan with the largest SKU as main product', async () => {
    const quant = (uuid: string, name: string, sku: string, kg: number) => ({
      secondaryUnitQty: kg,
      inventory: { sku, name: `Produk ${sku}` },
      location: { uuid, displayName: name },
    });
    const service = setup({
      warehouse: {
        findUnique: async () => ({ kartuTumpukanSource: 'REAL_STOCK' }),
      },
      quant: {
        findMany: async () => [
          quant(UUID_B, 'GBB 01/A10', 'X', 5),
          quant(UUID_A, 'GBB 01/A2', 'X', 60),
          quant(UUID_A, 'GBB 01/A2', 'Y', 40),
          quant(UUID_A, 'GBB 01/A2', 'Y', 40),
        ],
      },
    });
    const rows = await service.getQrLocations(7);
    expect(rows.map((r) => r.locationName)).toEqual([
      'GBB 01/A2',
      'GBB 01/A10',
    ]);
    expect(rows[0]).toMatchObject({
      uuid: UUID_A,
      mainSku: 'Y',
      mainProductName: 'Produk Y',
      skuCount: 2,
      recordCount: 3,
      totalQuantum: 140,
    });
  });

  it('shows the last successful sync, not a failed attempt', async () => {
    const success = new Date('2026-12-27T10:00:00Z');
    const failed = new Date('2026-12-28T10:00:00Z');
    const prisma = {
      location: {
        findFirst: async () => ({
          uuid: UUID_A,
          displayName: 'GBB 01/A2',
          warehouseId: 7,
          warehouse: { uuid: 'w', name: 'G', kartuTumpukanSource: 'REAL_STOCK' },
        }),
      },
      odooAccount: {
        findFirst: async () => ({
          lastSyncInventoryAt: failed,
          lastSyncInventoryStatus: 'FAILED',
        }),
      },
      odooSyncLog: { findFirst: async () => ({ finishedAt: success }) },
    };
    const info = await setup(prisma).getPublicInfo(UUID_A);
    expect(info.lastSyncAt).toBe(success);
  });

  describe('latest opname calculation', () => {
    const stack = (id: number, day: string, over: any = {}, opname: any = {}) => ({
      actualQty: null,
      calculationRows: null,
      note: null,
      requiresConfirmation: false,
      confirmedAt: null,
      ...over,
      item: {
        productUom: 'Pack',
        stockOpname: {
          id,
          uuid: `o${id}`,
          opnameNumber: `SO-${id}`,
          status: 'COMPLETED',
          completionDate: new Date(day),
          updatedAt: new Date(day),
          ...opname,
        },
      },
    });
    const rows = (expression: string, result: number) => ({
      actualQty: result,
      calculationRows: [{ expression, result }],
    });
    const draft = { status: 'DRAFT', completionDate: null };
    const latest = (stacks: any[]) =>
      setup({
        stockOpnameStack: { findMany: async () => stacks },
      }).getLatestOpnameCalculation(7, 1);

    it('uses a newer draft count', async () => {
      const result = await latest([
        stack(1, '2026-12-01', rows('10*5', 50)),
        stack(2, '2026-12-20', rows('10*6', 60), draft),
      ]);
      expect(result).toMatchObject({
        opnameNumber: 'SO-2',
        status: 'DRAFT',
        total: 60,
      });
    });

    it('skips empty opnames and unconfirmed prefilled drafts', async () => {
      const result = await latest([
        stack(1, '2026-12-01', rows('10*5', 50)),
        stack(2, '2026-12-10', { calculationRows: [] }),
        stack(
          3,
          '2026-12-20',
          { ...rows('10*5', 50), requiresConfirmation: true },
          draft,
        ),
      ]);
      expect(result).toMatchObject({ opnameNumber: 'SO-1', total: 50 });
    });

    it('totals exactly the rows it returns', async () => {
      const result = await latest([
        stack(1, '2026-12-01', rows('10*5', 50)),
        stack(1, '2026-12-01', { actualQty: 7 }),
      ]);
      expect(result?.calculations).toEqual([
        { expression: '10*5', result: 50 },
        { expression: '7', result: 7 },
      ]);
      expect(result?.total).toBe(57);
    });

    it('returns null when never counted', async () => {
      expect(await latest([stack(1, '2026-12-01')])).toBeNull();
    });
  });
});
