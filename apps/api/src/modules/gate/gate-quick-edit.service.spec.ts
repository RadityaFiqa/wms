import { BadRequestException, NotFoundException } from '@nestjs/common';
import { GateQuickEditService } from './gate-quick-edit.service';
import { planDocumentAssignment } from './gate-document-assignment.utils';

const DOC_UUID = 'doc-uuid';
const PRODUCT = 7;

const makeLine = (id: number, day: number, quantity: number, over: any = {}) => ({
  id,
  uuid: `line-${id}`,
  gateOperationId: id * 10,
  inventoryId: PRODUCT,
  quantity,
  notes: null,
  quantId: 3,
  locationId: 4,
  documentReferenceId: null,
  inventory: { name: 'Beras', uom: 'Pack 5 Kg' },
  ...over,
  gateOperation: {
    uuid: `op-${id}`,
    opNumber: `OUT-00000${id}`,
    status: 'PENDING',
    cardType: 'OUT',
    createdAt: new Date(Date.UTC(2026, 0, day)),
    ...over.gateOperation,
  },
});

describe('planDocumentAssignment', () => {
  const line = (id: number, day: number, quantity: number, over = {}) => ({
    id,
    inventoryId: PRODUCT,
    quantity,
    documentReferenceId: null,
    createdAt: new Date(Date.UTC(2026, 0, day)),
    lockedReason: null,
    ...over,
  });

  it('fills the oldest operation first and splits the one that does not fit', () => {
    const { planned, remainingAfter } = planDocumentAssignment(
      [line(1, 3, 50), line(2, 1, 60), line(3, 2, 30)],
      99,
      new Map([[PRODUCT, 100]]),
    );
    expect(planned.map((p) => [p.line.id, p.assignedQty, p.status])).toEqual([
      [2, 60, 'FULL'],
      [3, 30, 'FULL'],
      [1, 10, 'PARTIAL'],
    ]);
    expect(remainingAfter.get(PRODUCT)).toBe(0);
  });

  it('skips locked, already assigned and unknown products without using quantity', () => {
    const { planned, remainingAfter } = planDocumentAssignment(
      [
        line(1, 1, 5, { lockedReason: 'terkunci' }),
        line(2, 2, 5, { documentReferenceId: 99 }),
        line(3, 3, 5, { inventoryId: 8 }),
        line(4, 4, 5),
      ],
      99,
      new Map([[PRODUCT, 5]]),
    );
    expect(planned.map((p) => p.status)).toEqual([
      'SKIPPED',
      'SKIPPED',
      'SKIPPED',
      'FULL',
    ]);
    expect(remainingAfter.get(PRODUCT)).toBe(0);
  });
});

describe('GateQuickEditService', () => {
  let service: GateQuickEditService;
  let prisma: any;
  let lines: any[];

  beforeEach(() => {
    lines = [makeLine(1, 1, 60), makeLine(2, 2, 60)];
    prisma = {
      gateOperation: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      gateOperationProduct: {
        // Requested lines on lookup by uuid; none when checking document usage
        findMany: jest.fn(({ where }: any) =>
          Promise.resolve(
            where.uuid
              ? lines.filter((l) => where.uuid.in.includes(l.uuid))
              : [],
          ),
        ),
        findFirst: jest.fn().mockResolvedValue(null),
        groupBy: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        updateMany: jest.fn(),
        create: jest.fn(),
        delete: jest.fn(),
      },
      gateOperationDocumentReference: {
        createMany: jest.fn(),
        deleteMany: jest.fn(),
      },
      documentReference: {
        findUnique: jest.fn().mockResolvedValue({ documentNumber: 'OLD' }),
        findFirst: jest.fn().mockResolvedValue({
          id: 99,
          uuid: DOC_UUID,
          documentNumber: 'WH/OUT/1',
          state: 'done',
          pickingTypeCode: 'outgoing',
          items: [{ inventoryId: PRODUCT, uom: 'pack 5 kg', productQty: 100 }],
        }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((cb: any) => cb(prisma)),
    };
    service = new GateQuickEditService(prisma, {
      getWarehouseId: () => 1,
    } as any);
  });

  const input = { documentUuid: DOC_UUID, cargoUuids: ['line-1', 'line-2'] };

  it('previews against the quantity other operations left, without writing', async () => {
    prisma.gateOperationProduct.groupBy.mockResolvedValue([
      { inventoryId: PRODUCT, _sum: { quantity: 30 } },
    ]);
    const result = await service.previewDocumentAssignment(input);
    expect(result.products[0]).toMatchObject({
      documentQty: 100,
      remainingBefore: 70,
      remainingAfter: 0,
    });
    expect(result.lines.map((l) => l.assignedQty)).toEqual([60, 10]);
    expect(prisma.gateOperationProduct.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('assigns full lines and splits the partial one, keeping the total', async () => {
    await service.assignDocument(input);
    expect(prisma.gateOperationProduct.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [1] } },
      data: { documentReferenceId: 99 },
    });
    expect(prisma.gateOperationProduct.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { quantity: 20 },
    });
    expect(prisma.gateOperationProduct.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({
        gateOperationId: 20,
        quantity: 40,
        quantId: 3,
        locationId: 4,
        documentReferenceId: 99,
      }),
    );
  });

  it('drops the previous document when nothing is left on it', async () => {
    lines = [makeLine(1, 1, 60, { documentReferenceId: 55 })];
    await service.assignDocument({ ...input, cargoUuids: ['line-1'] });
    expect(
      prisma.gateOperationDocumentReference.deleteMany,
    ).toHaveBeenCalledWith({
      where: { OR: [{ gateOperationId: 10, documentReferenceId: 55 }] },
    });
  });

  it('does not make a done document primary while quantity is unassigned', async () => {
    const link = {
      documentReferenceId: 99,
      documentReference: { state: 'done' },
    };
    prisma.gateOperation.findMany.mockResolvedValue([
      {
        id: 10,
        products: [{ documentReferenceId: 99 }],
        documentReferences: [link],
      },
      {
        id: 20,
        products: [{ documentReferenceId: 99 }, { documentReferenceId: null }],
        documentReferences: [link],
      },
    ]);
    await service.assignDocument(input);
    expect(prisma.gateOperation.updateMany.mock.calls).toEqual([
      [{ where: { id: { in: [10] } }, data: { documentReferenceId: 99 } }],
    ]);
  });

  it('refuses a document of the other direction, missing lines and locked lines', async () => {
    await expect(
      service.assignDocument({ ...input, cargoUuids: ['other-warehouse'] }),
    ).rejects.toThrow(NotFoundException);

    lines = [makeLine(1, 1, 5, { gateOperation: { status: 'VERIFIED' } })];
    await expect(
      service.assignDocument({ ...input, cargoUuids: ['line-1'] }),
    ).rejects.toThrow(/VERIFIED/);

    lines = [makeLine(1, 1, 5, { gateOperation: { cardType: 'IN' } })];
    await expect(
      service.assignDocument({ ...input, cargoUuids: ['line-1'] }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.gateOperationProduct.updateMany).not.toHaveBeenCalled();
  });

  it('merges an unassigned line back into the free quantity of its stack', async () => {
    lines = [makeLine(1, 1, 60, { documentReferenceId: 55 })];
    prisma.gateOperationProduct.findFirst.mockResolvedValue({
      id: 9,
      quantity: 15,
    });
    const result = await service.unassignDocument('line-1');
    expect(prisma.gateOperationProduct.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { quantity: 75 },
    });
    expect(prisma.gateOperationProduct.delete).toHaveBeenCalledWith({
      where: { id: 1 },
    });
    expect(result.previousReference).toBe('OLD');
  });

  describe('updateDetails', () => {
    const op = {
      id: 1,
      opNumber: 'IN-000001/01/01/2026',
      status: 'PENDING',
      clientPartner: 'A',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    };

    it('saves date and client and reports both values for the audit log', async () => {
      prisma.gateOperation.findFirst.mockResolvedValue(op);
      prisma.gateOperation.update.mockImplementation(({ data }: any) =>
        Promise.resolve({ ...op, ...data }),
      );
      const result = await service.updateDetails('u', {
        createdAt: '2026-01-02T03:00:00.000Z',
        clientPartner: '',
      });
      expect(prisma.gateOperation.findFirst.mock.calls[0][0].where).toEqual({
        uuid: 'u',
        warehouseId: 1,
      });
      expect(result.before.clientPartner).toBe('A');
      expect(result.after).toEqual({
        createdAt: new Date('2026-01-02T03:00:00.000Z'),
        clientPartner: null,
      });
    });

    it('refuses verified operations and future dates', async () => {
      prisma.gateOperation.findFirst.mockResolvedValue({
        ...op,
        status: 'VERIFIED',
      });
      await expect(
        service.updateDetails('u', { clientPartner: 'B' }),
      ).rejects.toThrow(/VERIFIED/);

      prisma.gateOperation.findFirst.mockResolvedValue(op);
      await expect(
        service.updateDetails('u', {
          createdAt: new Date(Date.now() + 86_400_000).toISOString(),
        }),
      ).rejects.toThrow(/masa depan/);
      expect(prisma.gateOperation.update).not.toHaveBeenCalled();
    });
  });
});
