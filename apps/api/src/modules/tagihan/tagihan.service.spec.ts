import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { TagihanService } from '@/modules/tagihan/tagihan.service';

const item = (id: number, quantity: number) => ({
  id,
  uuid: `item-${id}`,
  productName: `P${id}`,
  uom: 'Kg',
  quantity,
});

const DOCS = [
  { id: 1, uuid: 'doc-1', documentNumber: 'OUT/1', pickingTypeCode: 'outgoing', refFax: 'MO/1', items: [item(1, 1000), item(2, 10)] },
  { id: 2, uuid: 'doc-2', documentNumber: 'IN/2', pickingTypeCode: 'incoming', refFax: 'MO/1', items: [item(3, 990)] },
];

const EXISTING = {
  id: 7,
  uuid: 'tagihan',
  type: 'REPROSES',
  documentNumber: 'SDI-1',
  statusId: null,
  notes: null,
  tagihanDate: new Date('2026-12-01T02:00:00Z'),
  documentReferences: [{ documentReferenceId: 1 }, { documentReferenceId: 2 }],
  summaries: [{ documentType: 'OUT', uom: 'KG', costPerUnit: 100 }],
  excludedItems: [{ documentReferenceItemId: 2 }],
  costComponents: [{ uuid: 'c1', name: 'Loading', quantity: 1000, costPerUnit: 20 }],
};

function setup(existing: any = EXISTING, duplicate: any = null) {
  const table = () => ({
    create: jest.fn(),
    createMany: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  });
  const tx = {
    tagihan: table(),
    tagihanSummary: table(),
    tagihanExcludedItem: table(),
    tagihanCostComponent: table(),
  };
  const prisma: any = {
    tagihan: {
      findFirst: jest.fn().mockResolvedValueOnce(existing).mockResolvedValueOnce(duplicate),
    },
    documentReference: { findMany: jest.fn().mockResolvedValue(DOCS) },
    $transaction: jest.fn((cb: any) => cb(tx)),
  };
  const service = new TagihanService(prisma, {} as any, {} as any);
  jest.spyOn(service, 'findOne').mockResolvedValue({} as any);
  return { service, tx };
}

describe('TagihanService.update', () => {
  it('saves a new SDI number and date', async () => {
    const { service, tx } = setup();
    await service.update(1, 'tagihan', {
      documentNumber: 'SDI-2',
      tagihanDate: '2026-12-05T03:30:00.000Z',
    });
    expect(tx.tagihan.update.mock.calls[0][0].data).toMatchObject({
      documentNumber: 'SDI-2',
      tagihanDate: new Date('2026-12-05T03:30:00.000Z'),
    });
  });

  it('rejects an SDI number that is already used', async () => {
    const { service } = setup(EXISTING, { id: 8 });
    await expect(service.update(1, 'tagihan', { documentNumber: 'SDI-2' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('keeps SDI number and date locked for Finance', async () => {
    const finance = { role: 'FINANCE' };
    await expect(
      setup().service.update(1, 'tagihan', { documentNumber: 'SDI-2' }, finance),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      setup().service.update(1, 'tagihan', { tagihanDate: '2026-12-05T03:30:00.000Z' }, finance),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('leaves excluded items out of the summary and total', async () => {
    const { service, tx } = setup();
    await service.update(1, 'tagihan', { excludedItemUuids: ['item-2'], costComponents: [] });
    expect(tx.tagihanSummary.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ documentType: 'OUT', quantity: 1000, subtotal: 100000 }),
      expect.objectContaining({ documentType: 'IN', quantity: 990, subtotal: 0 }),
    ]);
    expect(tx.tagihan.update.mock.calls[0][0].data.totalAmount).toBe(100000);
  });

  it('totals and replaces the cost components', async () => {
    const { service, tx } = setup();
    await service.update(1, 'tagihan', {
      costComponents: [
        { name: 'Loading', quantity: 1000, costPerUnit: 20.5 },
        { name: 'Reproses', quantity: 990, costPerUnit: 60 },
      ],
    });
    expect(tx.tagihan.update.mock.calls[0][0].data.totalAmount).toBe(79900);
    expect(tx.tagihanCostComponent.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ name: 'Loading', subtotal: 20500, sortOrder: 0 }),
      expect.objectContaining({ name: 'Reproses', subtotal: 59400, sortOrder: 1, tagihanId: 7 }),
    ]);
  });

  it('keeps stored exclusions and components when the payload omits them', async () => {
    const { service, tx } = setup();
    await service.update(1, 'tagihan', { notes: 'x' });
    expect(tx.tagihanExcludedItem.createMany.mock.calls[0][0].data).toEqual([
      { tagihanId: 7, documentReferenceItemId: 2 },
    ]);
    expect(tx.tagihan.update.mock.calls[0][0].data.totalAmount).toBe(20000);
  });

  it('drops both when the type is no longer Rebagging/Reproses', async () => {
    const { service, tx } = setup();
    await service.update(1, 'tagihan', { type: 'LOADING' });
    expect(tx.tagihanExcludedItem.createMany).not.toHaveBeenCalled();
    expect(tx.tagihanCostComponent.deleteMany).toHaveBeenCalled();
    expect(tx.tagihanCostComponent.createMany).not.toHaveBeenCalled();
  });
});

describe('TagihanService.getDocumentUsage', () => {
  it('groups the Tagihan of this warehouse by ERP document and purchase order', async () => {
    const a = { uuid: 'a', documentNumber: 'SDI-1', type: 'UNLOADING' };
    const b = { uuid: 'b', documentNumber: 'SDI-2', type: 'REBAGGING' };
    const prisma: any = {
      tagihanDocumentReference: {
        findMany: jest.fn().mockResolvedValue([
          { documentReference: { uuid: 'doc' }, tagihan: a },
          { documentReference: { uuid: 'doc' }, tagihan: b },
        ]),
      },
      tagihanNonCommodityDocument: {
        findMany: jest.fn().mockResolvedValue([{ documentPurchaseOrder: { uuid: 'po' }, tagihan: a }]),
      },
    };
    const service = new TagihanService(prisma, {} as any, {} as any);
    expect(await service.getDocumentUsage(1, ['doc', 'po', 'new'])).toEqual({ doc: [a, b], po: [a] });
    for (const table of [prisma.tagihanDocumentReference, prisma.tagihanNonCommodityDocument]) {
      expect(table.findMany.mock.calls[0][0].where.tagihan).toEqual({ warehouseId: 1 });
    }
  });
});
