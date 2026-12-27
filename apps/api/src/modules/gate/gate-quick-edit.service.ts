import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  AssignGateDocumentInput,
  GateDocumentAssignmentResult,
  UpdateGateOperationDetailsInput,
} from '@bulog-wms/schema';
import { PrismaService } from '@/core/prisma/prisma.service';
import { WarehouseContextService } from '@/core/warehouse-context/warehouse-context.service';
import {
  AssignableLine,
  PlannedLine,
  isSameUom,
  planDocumentAssignment,
  roundQty,
} from '@/modules/gate/gate-document-assignment.utils';

/** Clock difference tolerated before a date counts as "in the future" */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** The database may be remote and a bulk assignment touches many lines */
const BULK_TRANSACTION = { maxWait: 10_000, timeout: 60_000 };

const LINE_INCLUDE = {
  inventory: { select: { name: true, uom: true } },
  gateOperation: true,
} satisfies Prisma.GateOperationProductInclude;

type GateLine = Prisma.GateOperationProductGetPayload<{
  include: typeof LINE_INCLUDE;
}>;

type PlanLine = AssignableLine & { source: GateLine };

/** Edits made from a list (Stock Reconciliation) without opening the operation. */
@Injectable()
export class GateQuickEditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warehouseContext: WarehouseContextService,
  ) {}

  /** Change the date and/or client of a gate operation that is not final yet. */
  async updateDetails(uuid: string, body: UpdateGateOperationDetailsInput) {
    const operation = await this.prisma.gateOperation.findFirst({
      where: { uuid, warehouseId: this.warehouseContext.getWarehouseId() },
    });
    if (!operation) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }
    const lockedReason = this.getLockedReason(operation.status);
    if (lockedReason) throw new BadRequestException(lockedReason);

    const data: Prisma.GateOperationUpdateInput = {};
    if (body.createdAt !== undefined) {
      const createdAt = new Date(body.createdAt);
      if (createdAt.getTime() > Date.now() + FUTURE_TOLERANCE_MS) {
        throw new BadRequestException(
          'Tanggal gate operation tidak boleh di masa depan.',
        );
      }
      data.createdAt = createdAt;
    }
    if (body.clientPartner !== undefined) {
      data.clientPartner = body.clientPartner || null;
    }

    const updated = await this.prisma.gateOperation.update({
      where: { id: operation.id },
      data,
    });
    const pick = (op: typeof operation) => ({
      createdAt: op.createdAt,
      clientPartner: op.clientPartner,
    });
    return {
      uuid,
      opNumber: operation.opNumber,
      before: pick(operation),
      after: pick(updated),
    };
  }

  /** What assignDocument would do, without changing anything. */
  async previewDocumentAssignment(
    input: AssignGateDocumentInput,
  ): Promise<GateDocumentAssignmentResult> {
    const { result } = await this.plan(this.prisma, input);
    return result;
  }

  /**
   * Assign a document to the lines, oldest operation first, up to the remaining
   * document quantity. Quantity that does not fit keeps its current assignment.
   */
  async assignDocument(
    input: AssignGateDocumentInput,
  ): Promise<GateDocumentAssignmentResult> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockOperations(tx, input.cargoUuids);
      const { document, planned, result } = await this.plan(tx, input, true);

      const assigned = planned.filter((p) => p.assignedQty > 0);
      if (assigned.length === 0) {
        throw new BadRequestException(
          `Tidak ada baris yang bisa dihubungkan: ${planned[0].reason}.`,
        );
      }

      await tx.gateOperationProduct.updateMany({
        where: {
          id: {
            in: assigned
              .filter((p) => p.status === 'FULL')
              .map((p) => p.line.id),
          },
        },
        data: { documentReferenceId: document.id },
      });
      for (const { line, assignedQty } of assigned.filter(
        (p) => p.status === 'PARTIAL',
      )) {
        await tx.gateOperationProduct.update({
          where: { id: line.id },
          data: { quantity: roundQty(line.quantity - assignedQty) },
        });
        await tx.gateOperationProduct.create({
          data: {
            gateOperationId: line.source.gateOperationId,
            inventoryId: line.inventoryId,
            quantity: assignedQty,
            notes: line.source.notes,
            quantId: line.source.quantId,
            locationId: line.source.locationId,
            documentReferenceId: document.id,
          },
        });
      }

      const operationIds = Array.from(
        new Set(assigned.map((p) => p.line.source.gateOperationId)),
      );
      await tx.gateOperationDocumentReference.createMany({
        data: operationIds.map((gateOperationId) => ({
          gateOperationId,
          documentReferenceId: document.id,
        })),
        skipDuplicates: true,
      });
      await this.detachUnusedDocuments(
        tx,
        assigned.map((p) => p.line.source),
      );
      await this.fillPrimaryDocuments(tx, operationIds);

      return result;
    }, BULK_TRANSACTION);
  }

  /** Return a cargo line to "no document yet". */
  async unassignDocument(cargoUuid: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockOperations(tx, [cargoUuid]);
      const [line] = await this.findLines(tx, [cargoUuid]);
      const { gateOperation } = line;
      const lockedReason = this.getLockedReason(gateOperation.status);
      if (lockedReason) throw new BadRequestException(lockedReason);
      if (!line.documentReferenceId) {
        throw new BadRequestException('Baris ini belum memiliki dokumen.');
      }
      const document = await tx.documentReference.findUnique({
        where: { id: line.documentReferenceId },
        select: { documentNumber: true },
      });

      // Merge back into the unassigned part of the same stack, if there is one
      const target = await tx.gateOperationProduct.findFirst({
        where: {
          gateOperationId: line.gateOperationId,
          inventoryId: line.inventoryId,
          quantId: line.quantId,
          locationId: line.locationId,
          documentReferenceId: null,
        },
        orderBy: { id: 'asc' },
      });
      if (target) {
        await tx.gateOperationProduct.update({
          where: { id: target.id },
          data: { quantity: roundQty(target.quantity + line.quantity) },
        });
        await tx.gateOperationProduct.delete({ where: { id: line.id } });
      } else {
        await tx.gateOperationProduct.update({
          where: { id: line.id },
          data: { documentReferenceId: null },
        });
      }

      await this.detachUnusedDocuments(tx, [line]);
      // Unassigned quantity counts against the primary document. Under a done
      // document it would no longer be pending, so release that one.
      await tx.gateOperation.updateMany({
        where: {
          id: line.gateOperationId,
          documentReference: { state: 'done' },
        },
        data: { documentReferenceId: null },
      });
      await this.fillPrimaryDocuments(tx, [line.gateOperationId]);

      return {
        operationUuid: gateOperation.uuid,
        previousReference: document?.documentNumber ?? null,
        quantity: line.quantity,
      };
    }, BULK_TRANSACTION);
  }

  private getLockedReason(status: string): string | null {
    if (status === 'VERIFIED') {
      return 'Gate operation sudah VERIFIED dan tidak dapat diubah';
    }
    if (status !== 'PENDING') {
      return 'Gate operation sudah dibatalkan atau ditolak';
    }
    return null;
  }

  /** All requested lines of the active warehouse; fails when one is missing. */
  private async findLines(
    tx: Prisma.TransactionClient,
    cargoUuids: string[],
  ): Promise<GateLine[]> {
    const uuids = Array.from(new Set(cargoUuids));
    const lines = await tx.gateOperationProduct.findMany({
      where: {
        uuid: { in: uuids },
        gateOperation: { warehouseId: this.warehouseContext.getWarehouseId() },
      },
      include: LINE_INCLUDE,
    });
    if (lines.length !== uuids.length) {
      throw new NotFoundException(
        'Sebagian baris sudah tidak ada. Muat ulang halaman lalu pilih kembali.',
      );
    }
    return lines;
  }

  private async lockOperations(
    tx: Prisma.TransactionClient,
    cargoUuids: string[],
  ) {
    const lines = await this.findLines(tx, cargoUuids);
    const ids = Array.from(new Set(lines.map((l) => l.gateOperationId)));
    await tx.$queryRaw`SELECT id FROM "GateOperation" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
  }

  private async plan(
    tx: Prisma.TransactionClient,
    { documentUuid, cargoUuids }: AssignGateDocumentInput,
    lock = false,
  ) {
    const document = await tx.documentReference.findFirst({
      where: {
        uuid: documentUuid,
        warehouseId: this.warehouseContext.getWarehouseId(),
      },
      include: { items: true },
    });
    if (!document) {
      throw new NotFoundException('Dokumen referensi tidak ditemukan.');
    }
    if (lock) {
      await tx.$queryRaw`SELECT id FROM "DocumentReference" WHERE id = ${document.id} FOR UPDATE`;
    }

    const lines = await this.findLines(tx, cargoUuids);
    const expected = document.pickingTypeCode === 'incoming' ? 'IN' : 'OUT';
    if (lines.some((l) => l.gateOperation.cardType !== expected)) {
      throw new BadRequestException(
        `Dokumen ${document.documentNumber} hanya untuk gate operation ${
          expected === 'IN' ? 'Masuk' : 'Keluar'
        }.`,
      );
    }

    // Free document quantity per product: ERP quantity minus what gate
    // operations already realized
    const products = new Map(lines.map((l) => [l.inventoryId, l.inventory]));
    const realized = await tx.gateOperationProduct.groupBy({
      by: ['inventoryId'],
      where: {
        documentReferenceId: document.id,
        inventoryId: { in: Array.from(products.keys()) },
        gateOperation: { status: { notIn: ['CANCELED', 'REJECTED'] } },
      },
      _sum: { quantity: true },
    });
    const documentQty = new Map<number, number>();
    const remaining = new Map<number, number>();
    for (const [inventoryId, { uom }] of products) {
      const items = document.items.filter(
        (it) => it.inventoryId === inventoryId && isSameUom(it.uom, uom),
      );
      if (items.length === 0) continue;
      const total = items.reduce(
        (sum, it) => sum + (it.productQty || it.quantity || 0),
        0,
      );
      const used =
        realized.find((r) => r.inventoryId === inventoryId)?._sum.quantity ?? 0;
      documentQty.set(inventoryId, total);
      remaining.set(inventoryId, Math.max(0, roundQty(total - used)));
    }

    const { planned, remainingAfter } = planDocumentAssignment<PlanLine>(
      lines.map((l) => ({
        id: l.id,
        inventoryId: l.inventoryId,
        quantity: l.quantity,
        documentReferenceId: l.documentReferenceId,
        createdAt: l.gateOperation.createdAt,
        lockedReason: this.getLockedReason(l.gateOperation.status),
        source: l,
      })),
      document.id,
      remaining,
    );

    const result: GateDocumentAssignmentResult = {
      document: {
        uuid: document.uuid,
        documentNumber: document.documentNumber,
        state: document.state,
      },
      lines: planned.map((p) => this.toResultLine(p)),
      products: Array.from(remaining, ([inventoryId, before]) => ({
        name: products.get(inventoryId)!.name,
        uom: products.get(inventoryId)!.uom,
        documentQty: documentQty.get(inventoryId)!,
        remainingBefore: before,
        remainingAfter: remainingAfter.get(inventoryId)!,
      })),
    };
    return { document, planned, result };
  }

  private toResultLine({
    line: { source },
    assignedQty,
    status,
    reason,
  }: PlannedLine<PlanLine>) {
    return {
      cargoUuid: source.uuid,
      operationUuid: source.gateOperation.uuid,
      opNumber: source.gateOperation.opNumber,
      createdAt: source.gateOperation.createdAt,
      uom: source.inventory.uom,
      quantity: source.quantity,
      assignedQty,
      status,
      reason,
    };
  }

  /** Drop links to documents the operations no longer have any quantity on. */
  private async detachUnusedDocuments(
    tx: Prisma.TransactionClient,
    previousLines: Pick<GateLine, 'gateOperationId' | 'documentReferenceId'>[],
  ) {
    const pairs = new Map<string, { gateOperationId: number; documentReferenceId: number }>();
    for (const { gateOperationId, documentReferenceId } of previousLines) {
      if (documentReferenceId === null) continue;
      pairs.set(`${gateOperationId}:${documentReferenceId}`, {
        gateOperationId,
        documentReferenceId,
      });
    }
    if (pairs.size === 0) return;

    const stillUsed = await tx.gateOperationProduct.findMany({
      where: { OR: Array.from(pairs.values()) },
      select: { gateOperationId: true, documentReferenceId: true },
    });
    for (const l of stillUsed) {
      pairs.delete(`${l.gateOperationId}:${l.documentReferenceId}`);
    }
    if (pairs.size === 0) return;

    const unused = Array.from(pairs.values());
    await tx.gateOperationDocumentReference.deleteMany({
      where: { OR: unused },
    });
    await tx.gateOperation.updateMany({
      where: {
        OR: unused.map((p) => ({
          id: p.gateOperationId,
          documentReferenceId: p.documentReferenceId,
        })),
      },
      data: { documentReferenceId: null },
    });
  }

  /**
   * Give operations without a primary document one of their linked documents.
   * A done document only qualifies when nothing is left unassigned: unassigned
   * quantity counts against the primary document and would silently drop out of
   * the pending list.
   */
  private async fillPrimaryDocuments(
    tx: Prisma.TransactionClient,
    operationIds: number[],
  ) {
    const operations = await tx.gateOperation.findMany({
      where: { id: { in: operationIds }, documentReferenceId: null },
      select: {
        id: true,
        products: { select: { documentReferenceId: true } },
        documentReferences: {
          orderBy: { createdAt: 'asc' },
          select: {
            documentReferenceId: true,
            documentReference: { select: { state: true } },
          },
        },
      },
    });

    const operationsByDocument = new Map<number, number[]>();
    for (const op of operations) {
      const hasUnassigned = op.products.some(
        (p) => p.documentReferenceId === null,
      );
      const link = op.documentReferences.find(
        (l) => !hasUnassigned || l.documentReference.state !== 'done',
      );
      if (!link) continue;
      const ids = operationsByDocument.get(link.documentReferenceId) ?? [];
      ids.push(op.id);
      operationsByDocument.set(link.documentReferenceId, ids);
    }
    for (const [documentReferenceId, ids] of operationsByDocument) {
      await tx.gateOperation.updateMany({
        where: { id: { in: ids } },
        data: { documentReferenceId },
      });
    }
  }
}
