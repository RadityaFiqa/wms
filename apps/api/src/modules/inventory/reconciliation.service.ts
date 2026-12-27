import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import {
  Prisma,
  type GateOperation,
  type GateOperationProduct,
} from '@prisma/client';
import type {
  ClientReconciliation,
  GateTicket,
  PendingGateLine,
} from '@bulog-wms/schema';
import { PrismaService } from '@/core/prisma/prisma.service';
import { PENDING_GATE_PRODUCT_WHERE } from '@/core/utils/stock-reconciliation';
import {
  type ClientEntry,
  groupByClient,
} from '@/modules/inventory/client-reconciliation.utils';

const TICKET_SELECT = {
  uuid: true,
  opNumber: true,
  status: true,
  clientPartner: true,
  createdAt: true,
} satisfies Prisma.GateOperationSelect;

type PendingGateOperation = GateOperation & {
  documentReference: { documentNumber: string } | null;
};
type PendingGateProduct = Pick<GateOperationProduct, 'uuid' | 'quantity'> & {
  documentReference: { documentNumber: string; state: string } | null;
};

const ACTIVE_GATE_OPERATION = {
  status: { notIn: ['CANCELED', 'REJECTED'] },
} satisfies Prisma.GateOperationWhereInput;

// A done document linked to an active gate operation only through the junction table
// (no gate line allocated to it) still counts: its whole ERP qty is an adjustment.
const LINKED_TO_ACTIVE_GATE_OPERATION = {
  gateOperationLinks: { some: { gateOperation: ACTIVE_GATE_OPERATION } },
} satisfies Prisma.DocumentReferenceWhereInput;

type DoneDocument = Awaited<
  ReturnType<ReconciliationService['findDoneDocuments']>
>[number];

type DocMoveLine = {
  inventoryId: number;
  quantity: number;
  sourceLocationId: number | null;
  destinationLocationId: number | null;
};

@Injectable()
export class ReconciliationService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Stacks a done document moved this product from/to according to its ERP move lines,
   * used to place an adjustment when no gate line of the document has a location.
   */
  private getMoveLineLocations(
    pickingTypeCode: string,
    moveLines: DocMoveLine[],
    inventoryId: number,
    isValidLocation: (locationId: number) => boolean,
  ): Map<number, number> {
    const result = new Map<number, number>();
    for (const line of moveLines) {
      if (line.inventoryId !== inventoryId || line.quantity <= 0) continue;
      const locId =
        pickingTypeCode === 'incoming'
          ? line.destinationLocationId
          : line.sourceLocationId;
      if (!locId || !isValidLocation(locId)) continue;
      result.set(locId, (result.get(locId) || 0) + line.quantity);
    }
    return result;
  }

  private distributeAdjustment(
    adjustment: number,
    locations: { id: number; qty: number }[],
  ): Map<number, number> {
    const result = new Map<number, number>();
    if (locations.length === 0) return result;

    const totalQty = locations.reduce((sum, loc) => sum + loc.qty, 0);
    if (totalQty === 0) {
      let remaining = adjustment;
      for (let i = 0; i < locations.length; i++) {
        const loc = locations[i];
        if (i === locations.length - 1) {
          result.set(loc.id, remaining);
        } else {
          const share = Math.round(adjustment / locations.length);
          result.set(loc.id, share);
          remaining -= share;
        }
      }
      return result;
    }

    let distributedSum = 0;
    const shares = locations.map((loc) => {
      const exactShare = (adjustment * loc.qty) / totalQty;
      const roundedShare = Math.round(exactShare);
      distributedSum += roundedShare;
      return { id: loc.id, qty: loc.qty, roundedShare, exactShare };
    });

    const difference = adjustment - distributedSum;
    if (difference !== 0) {
      shares.sort((a, b) => {
        const remA = a.exactShare - a.roundedShare;
        const remB = b.exactShare - b.roundedShare;
        return difference > 0 ? remB - remA : remA - remB;
      });

      const step = difference > 0 ? 1 : -1;
      for (let i = 0; i < Math.abs(difference); i++) {
        const index = i % shares.length;
        shares[index].roundedShare += step;
      }
    }

    for (const s of shares) {
      result.set(s.id, s.roundedShare);
    }

    return result;
  }

  private toPendingLine(
    op: PendingGateOperation,
    product: PendingGateProduct,
  ): PendingGateLine {
    return {
      uuid: op.uuid,
      cargoUuid: product.uuid,
      status: op.status,
      opNumber: op.opNumber,
      cardType: op.cardType,
      driverName: op.driverName,
      licensePlate: op.licensePlate,
      clientPartner: op.clientPartner || '-',
      createdAt: op.createdAt,
      quantity: product.quantity,
      // The document of this line itself; a line without one still counts
      // against the primary document of the operation
      documentNumber: product.documentReference?.documentNumber ?? null,
      documentState: product.documentReference?.state ?? null,
      primaryDocumentNumber: op.documentReference?.documentNumber ?? null,
    };
  }

  /**
   * The stock difference of the reconciliation list (pending gate quantity and
   * adjustments of done documents) as client -> product -> location.
   */
  async getClientReconciliation(
    warehouseId: number,
    query: { productId?: string; locationId?: string },
  ): Promise<ClientReconciliation[]> {
    const [products, documents, locations] = await Promise.all([
      this.prisma.gateOperationProduct.findMany({
        where: {
          AND: [
            PENDING_GATE_PRODUCT_WHERE,
            { gateOperation: { warehouseId, ...ACTIVE_GATE_OPERATION } },
          ],
        },
        include: {
          documentReference: {
            select: { documentNumber: true, state: true, partnerName: true },
          },
          gateOperation: {
            include: { documentReference: { select: { documentNumber: true } } },
          },
        },
      }),
      this.findDoneDocuments(warehouseId),
      this.prisma.location.findMany({
        where: { warehouseId },
        select: { id: true, uuid: true, displayName: true },
      }),
    ]);
    const locationsById = new Map(locations.map((l) => [l.id, l]));
    const adjustments = this.collectAdjustments(
      documents,
      new Set(locationsById.keys()),
    );

    const inventories = await this.prisma.inventory.findMany({
      where: {
        id: {
          in: [...products, ...adjustments].map((p) => p.inventoryId),
        },
        ...(query.productId ? { uuid: query.productId } : {}),
      },
      select: { id: true, uuid: true, name: true, sku: true, uom: true },
    });
    const inventoriesById = new Map(inventories.map((i) => [i.id, i]));

    const entries: ClientEntry[] = [];
    const add = (
      clientName: string | null,
      inventoryId: number,
      locationId: number | null,
      entry: Pick<ClientEntry, 'line' | 'adjustment'>,
    ) => {
      const inventory = inventoriesById.get(inventoryId);
      const location = locationsById.get(locationId ?? 0) ?? null;
      if (!inventory) return;
      if (query.locationId && location?.uuid !== query.locationId) return;
      const { uuid, name, sku, uom } = inventory;
      entries.push({
        clientName,
        product: { uuid, name, sku, uom: uom || 'Unit' },
        location,
        ...entry,
      });
    };

    for (const p of products) {
      add(
        p.gateOperation.clientPartner ||
          p.documentReference?.partnerName ||
          null,
        p.inventoryId,
        p.locationId,
        { line: this.toPendingLine(p.gateOperation, p) },
      );
    }
    for (const a of adjustments) {
      const { document } = a;
      // The client of the gate operation (the newest one that has it); the
      // partner of the document is often an internal Bulog unit
      const tickets = this.getTickets(document);
      const clientName =
        tickets.find((t) => t.clientPartner)?.clientPartner ||
        document.partnerName ||
        null;
      const shares: [number | null, number][] =
        a.byLocation.size > 0
          ? Array.from(a.byLocation)
          : [[null, a.adjustment]];
      for (const [locationId, adjustmentQty] of shares) {
        add(clientName, a.inventoryId, locationId, {
          adjustment: {
            documentUuid: document.uuid,
            documentNumber: document.documentNumber,
            cardType: document.pickingTypeCode === 'incoming' ? 'IN' : 'OUT',
            erpQty: a.erpQty,
            gateQty: a.gateQty,
            adjustmentQty,
            tickets,
          },
        });
      }
    }

    return groupByClient(entries);
  }

  /**
   * Calculates ERP Stock reconciliation for all products in the active warehouse.
   */
  async getReconciliationList(
    warehouseId: number,
    query?: { productId?: string; locationId?: string },
  ) {
    let locationDbId: number | undefined;
    if (query?.locationId) {
      const loc = await this.prisma.location.findFirst({
        where: {
          uuid: query.locationId,
          warehouseId,
        },
      });
      if (loc) {
        locationDbId = loc.id;
      } else {
        return [];
      }
    }

    // 1. Get inventories (catalog) matching productId if provided
    const inventories = await this.prisma.inventory.findMany({
      where: {
        ...(query?.productId ? { uuid: query.productId } : {}),
      },
      include: {
        quants: {
          where: {
            location: {
              warehouseId,
              ...(locationDbId ? { id: locationDbId } : {}),
            },
          },
        },
      },
    });

    // 2. Fetch active gate operations contributing to the discrepancy
    const activeGateOperations = await this.prisma.gateOperation.findMany({
      where: {
        warehouseId,
        status: {
          notIn: ['CANCELED', 'REJECTED'],
        },
        products: {
          some: {
            ...PENDING_GATE_PRODUCT_WHERE,
            ...(query?.productId
              ? { inventory: { uuid: query.productId } }
              : {}),
            ...(locationDbId ? { locationId: locationDbId } : {}),
          },
        },
      },
      include: {
        products: {
          where: {
            ...PENDING_GATE_PRODUCT_WHERE,
            ...(query?.productId
              ? { inventory: { uuid: query.productId } }
              : {}),
            ...(locationDbId ? { locationId: locationDbId } : {}),
          },
        },
      },
    });

    // Collect all related products
    const relatedProductIds = new Set<number>();
    for (const op of activeGateOperations) {
      for (const p of op.products) {
        relatedProductIds.add(p.inventoryId);
      }
    }

    const inventoryDbIds = inventories.map((inv) => inv.id);

    // Fetch completed Document References to compute adjustmentQty
    const completedDocs = await this.prisma.documentReference.findMany({
      where: {
        warehouseId,
        state: 'done',
        items: {
          some: {
            inventoryId: { in: inventoryDbIds },
          },
        },
        OR: [
          {
            operationProducts: {
              some: {
                inventoryId: { in: inventoryDbIds },
                gateOperation: {
                  status: {
                    notIn: ['CANCELED', 'REJECTED'],
                  },
                },
              },
            },
          },
          {
            gateOperations: {
              some: {
                status: {
                  notIn: ['CANCELED', 'REJECTED'],
                },
                products: {
                  some: {
                    inventoryId: { in: inventoryDbIds },
                    documentReferenceId: null,
                  },
                },
              },
            },
          },
          LINKED_TO_ACTIVE_GATE_OPERATION,
        ],
      },
      include: {
        items: {
          where: {
            inventoryId: { in: inventoryDbIds },
          },
        },
        operationProducts: {
          where: {
            inventoryId: { in: inventoryDbIds },
            gateOperation: {
              status: {
                notIn: ['CANCELED', 'REJECTED'],
              },
            },
          },
        },
        gateOperations: {
          where: {
            status: {
              notIn: ['CANCELED', 'REJECTED'],
            },
          },
          include: {
            products: {
              where: {
                inventoryId: { in: inventoryDbIds },
                documentReferenceId: null,
              },
            },
          },
        },
      },
    });

    const adjustmentsMap = new Map<number, number>();
    for (const doc of completedDocs) {
      const pickingTypeCode = doc.pickingTypeCode;
      if (pickingTypeCode !== 'incoming' && pickingTypeCode !== 'outgoing') {
        continue;
      }

      const docGateProducts = [
        ...doc.operationProducts,
        ...doc.gateOperations.flatMap((op) => op.products),
      ];

      const docGateProductsMap = new Map<number, number>();
      for (const gp of docGateProducts) {
        docGateProductsMap.set(
          gp.inventoryId,
          (docGateProductsMap.get(gp.inventoryId) || 0) + gp.quantity,
        );
      }

      for (const item of doc.items) {
        const invId = item.inventoryId;
        const erpQty = item.productQty;
        const sumGateQty = docGateProductsMap.get(invId) || 0;

        if (sumGateQty !== erpQty) {
          let adjustment = 0;
          if (pickingTypeCode === 'incoming') {
            adjustment = sumGateQty - erpQty;
          } else if (pickingTypeCode === 'outgoing') {
            adjustment = erpQty - sumGateQty;
          }
          if (adjustment !== 0) {
            adjustmentsMap.set(
              invId,
              (adjustmentsMap.get(invId) || 0) + adjustment,
            );
          }
        }
      }
    }

    // 3. Map unassigned quantities by product
    const pendingQuantitiesMap = new Map<
      number,
      { incoming: number; outgoing: number }
    >();

    for (const op of activeGateOperations) {
      const isOut = op.cardType === 'OUT';
      for (const opProd of op.products) {
        const invId = opProd.inventoryId;
        const current = pendingQuantitiesMap.get(invId) || {
          incoming: 0,
          outgoing: 0,
        };
        if (isOut) {
          current.outgoing += opProd.quantity;
        } else {
          current.incoming += opProd.quantity;
        }
        pendingQuantitiesMap.set(invId, current);
      }
    }

    // 4. Combine and calculate metrics
    const reconciliationRows = inventories.map((inv) => {
      const pending = pendingQuantitiesMap.get(inv.id) || {
        incoming: 0,
        outgoing: 0,
      };
      const erpStock = inv.quants.reduce((sum, q) => sum + q.quantity, 0);
      const adjustmentQty = adjustmentsMap.get(inv.id) || 0;

      // physicalAdjustment = incoming - outgoing
      const physicalAdjustment = pending.incoming - pending.outgoing;
      const calculatedPhysical = erpStock + physicalAdjustment + adjustmentQty;
      const stockDifference = erpStock - calculatedPhysical;

      // Backward compatibility fields
      const pendingGateQty = pending.outgoing - pending.incoming;
      const expectedStock = erpStock - pendingGateQty;

      return {
        productId: inv.id,
        product: {
          uuid: inv.uuid,
          sku: inv.sku,
          name: inv.name,
          uom: inv.uom || 'Unit',
        },
        erpStock,
        physicalAdjustment,
        adjustmentQty,
        calculatedPhysical,
        stockDifference,
        pendingIncoming: pending.incoming,
        pendingOutgoing: pending.outgoing,
        pendingGateQty,
        expectedStock,
      };
    });

    return reconciliationRows
      .filter(
        (row) =>
          row.erpStock > 0 ||
          relatedProductIds.has(row.productId) ||
          (adjustmentsMap.get(row.productId) || 0) !== 0,
      )
      .sort((a, b) => a.product.name.localeCompare(b.product.name));
  }

  /**
   * Get detail reconciliation and drill down sources for a single product.
   */
  async getReconciliationDetail(warehouseId: number, inventoryUuid: string) {
    const inventory = await this.prisma.inventory.findUnique({
      where: { uuid: inventoryUuid },
      include: {
        quants: {
          where: {
            location: {
              warehouseId,
            },
          },
          include: {
            location: true,
          },
        },
      },
    });

    if (!inventory) {
      throw new NotFoundException('Produk tidak ditemukan.');
    }

    // Get all locations in the warehouse to map details
    const dbLocations = await this.prisma.location.findMany({
      where: { warehouseId },
    });
    const locationsMap = new Map<number, (typeof dbLocations)[number]>(
      dbLocations.map((l) => [l.id, l]),
    );

    // Fetch active contributing gate operations for this product
    const contributingGateOps = await this.prisma.gateOperation.findMany({
      where: {
        warehouseId,
        status: {
          notIn: ['CANCELED', 'REJECTED'],
        },
        products: {
          some: {
            inventoryId: inventory.id,
            ...PENDING_GATE_PRODUCT_WHERE,
          },
        },
      },
      include: {
        products: {
          where: {
            inventoryId: inventory.id,
            ...PENDING_GATE_PRODUCT_WHERE,
          },
          include: {
            location: true,
            documentReference: {
              select: { uuid: true, documentNumber: true, state: true },
            },
          },
        },
        documentReference: true,
      },
    });

    // Fetch completed Document References for this product to calculate adjustments
    const completedDocs = await this.prisma.documentReference.findMany({
      where: {
        warehouseId,
        state: 'done',
        items: {
          some: {
            inventoryId: inventory.id,
          },
        },
        OR: [
          {
            operationProducts: {
              some: {
                inventoryId: inventory.id,
                gateOperation: {
                  status: {
                    notIn: ['CANCELED', 'REJECTED'],
                  },
                },
              },
            },
          },
          {
            gateOperations: {
              some: {
                status: {
                  notIn: ['CANCELED', 'REJECTED'],
                },
                products: {
                  some: {
                    inventoryId: inventory.id,
                    documentReferenceId: null,
                  },
                },
              },
            },
          },
          LINKED_TO_ACTIVE_GATE_OPERATION,
        ],
      },
      include: {
        items: {
          where: {
            inventoryId: inventory.id,
          },
        },
        moveLines: {
          where: {
            inventoryId: inventory.id,
          },
        },
        operationProducts: {
          where: {
            inventoryId: inventory.id,
            gateOperation: {
              status: {
                notIn: ['CANCELED', 'REJECTED'],
              },
            },
          },
        },
        gateOperations: {
          where: {
            status: {
              notIn: ['CANCELED', 'REJECTED'],
            },
          },
          include: {
            products: {
              where: {
                inventoryId: inventory.id,
                documentReferenceId: null,
              },
            },
          },
        },
      },
    });

    const locationAdjustmentsMap = new Map<number, number>();
    const adjustmentDetails: any[] = [];
    let totalAdjustmentQty = 0;

    for (const doc of completedDocs) {
      const pickingTypeCode = doc.pickingTypeCode;
      if (pickingTypeCode !== 'incoming' && pickingTypeCode !== 'outgoing') {
        continue;
      }

      const item = doc.items[0];
      if (!item) continue;

      const erpQty = item.productQty;
      const locQties = new Map<number, number>();
      let sumGateQty = 0;

      const docGateProducts = [
        ...doc.operationProducts,
        ...doc.gateOperations.flatMap((op) => op.products),
      ];

      for (const gp of docGateProducts) {
        sumGateQty += gp.quantity;
        if (gp.locationId) {
          locQties.set(
            gp.locationId,
            (locQties.get(gp.locationId) || 0) + gp.quantity,
          );
        }
      }

      if (sumGateQty !== erpQty) {
        let adjustment = 0;
        if (pickingTypeCode === 'incoming') {
          adjustment = sumGateQty - erpQty;
        } else if (pickingTypeCode === 'outgoing') {
          adjustment = erpQty - sumGateQty;
        }

        if (adjustment !== 0) {
          totalAdjustmentQty += adjustment;
          adjustmentDetails.push({
            documentNumber: doc.documentNumber,
            productName: item.productName,
            erpQty,
            totalGateOperationQty: sumGateQty,
            difference: sumGateQty - erpQty,
            adjustmentQty: adjustment,
            type: pickingTypeCode === 'incoming' ? 'IN' : 'OUT',
          });

          // Proportional distribution of adjustment to locations
          const adjustmentBase =
            locQties.size > 0
              ? locQties
              : this.getMoveLineLocations(
                  pickingTypeCode,
                  doc.moveLines,
                  inventory.id,
                  (locId) => locationsMap.has(locId),
                );
          if (adjustmentBase.size > 0) {
            const locList = Array.from(adjustmentBase.entries()).map(
              ([id, qty]) => ({
                id,
                qty,
              }),
            );
            const distributed = this.distributeAdjustment(adjustment, locList);
            for (const [locId, locAdj] of distributed.entries()) {
              locationAdjustmentsMap.set(
                locId,
                (locationAdjustmentsMap.get(locId) || 0) + locAdj,
              );
            }
          }
        }
      }
    }

    // Identify all unique locations for this product (having quants, contributing gate operations, or completed documents gate operations)
    const uniqueLocationIds = new Set<number>();
    for (const q of inventory.quants) {
      uniqueLocationIds.add(q.locationId);
    }
    for (const op of contributingGateOps) {
      for (const p of op.products) {
        if (p.locationId) {
          uniqueLocationIds.add(p.locationId);
        }
      }
    }
    for (const doc of completedDocs) {
      const docGateProducts = [
        ...doc.operationProducts,
        ...doc.gateOperations.flatMap((op) => op.products),
      ];
      for (const gp of docGateProducts) {
        if (gp.locationId) {
          uniqueLocationIds.add(gp.locationId);
        }
      }
    }
    for (const locId of locationAdjustmentsMap.keys()) {
      uniqueLocationIds.add(locId);
    }

    // Group contributing gate operations by location
    const opsByLocationMap = new Map<number, any[]>();
    for (const op of contributingGateOps) {
      for (const p of op.products) {
        if (!p.locationId) continue;
        const list = opsByLocationMap.get(p.locationId) || [];
        list.push(this.toPendingLine(op, p));
        opsByLocationMap.set(p.locationId, list);
      }
    }

    // Calculate details for each location
    const locationsBreakdown = Array.from(uniqueLocationIds).map((locId) => {
      const loc = locationsMap.get(locId);
      const erpQty = inventory.quants
        .filter((q) => q.locationId === locId)
        .reduce((sum, q) => sum + q.quantity, 0);

      const gateOpsList = opsByLocationMap.get(locId) || [];

      // Calculate physical adjustment
      let pendingIncoming = 0;
      let pendingOutgoing = 0;
      for (const op of gateOpsList) {
        if (op.cardType === 'IN') {
          pendingIncoming += op.quantity;
        } else {
          pendingOutgoing += op.quantity;
        }
      }

      const adjustmentQty = locationAdjustmentsMap.get(locId) || 0;
      const physicalAdjustment = pendingIncoming - pendingOutgoing;
      const calculatedPhysical = erpQty + physicalAdjustment + adjustmentQty;
      const stockDifference = erpQty - calculatedPhysical;

      return {
        locationId: locId,
        locationUuid: loc?.uuid || '',
        locationName: loc?.displayName || `Lokasi #${locId}`,
        erpQty,
        physicalAdjustment,
        adjustmentQty,
        calculatedPhysical,
        stockDifference,
        pendingIncoming,
        pendingOutgoing,
        gateOperations: gateOpsList.sort(
          (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
        ),
      };
    });

    const totalErpStock = inventory.quants.reduce(
      (sum, q) => sum + q.quantity,
      0,
    );
    let totalIncoming = 0;
    let totalOutgoing = 0;
    for (const op of contributingGateOps) {
      const isOut = op.cardType === 'OUT';
      for (const p of op.products) {
        if (isOut) {
          totalOutgoing += p.quantity;
        } else {
          totalIncoming += p.quantity;
        }
      }
    }

    const physicalAdjustment = totalIncoming - totalOutgoing;
    const calculatedPhysical =
      totalErpStock + physicalAdjustment + totalAdjustmentQty;
    const stockDifference = totalErpStock - calculatedPhysical;

    const pendingGateQty = totalOutgoing - totalIncoming;
    const expectedStock = totalErpStock - pendingGateQty;

    return {
      product: {
        uuid: inventory.uuid,
        sku: inventory.sku,
        name: inventory.name,
        uom: inventory.uom || 'Unit',
      },
      erpStock: totalErpStock,
      physicalAdjustment,
      adjustmentQty: totalAdjustmentQty,
      calculatedPhysical,
      stockDifference,
      pendingGateQty,
      expectedStock,
      locations: locationsBreakdown.sort((a, b) =>
        a.locationName.localeCompare(b.locationName),
      ),
      adjustmentDetails,
    };
  }

  /** Done documents with an active gate operation, with what their adjustment needs. */
  private findDoneDocuments(warehouseId: number) {
    return this.prisma.documentReference.findMany({
      where: {
        warehouseId,
        state: 'done',
        pickingTypeCode: { in: ['incoming', 'outgoing'] },
        OR: [
          {
            operationProducts: {
              some: { gateOperation: ACTIVE_GATE_OPERATION },
            },
          },
          { gateOperations: { some: ACTIVE_GATE_OPERATION } },
          LINKED_TO_ACTIVE_GATE_OPERATION,
        ],
      },
      omit: { rawPayload: true },
      include: {
        items: true,
        moveLines: true,
        operationProducts: {
          where: { gateOperation: ACTIVE_GATE_OPERATION },
          include: { gateOperation: { select: TICKET_SELECT } },
        },
        gateOperations: {
          where: ACTIVE_GATE_OPERATION,
          include: { products: { where: { documentReferenceId: null } } },
        },
        gateOperationLinks: {
          where: { gateOperation: ACTIVE_GATE_OPERATION },
          select: { gateOperation: { select: TICKET_SELECT } },
        },
      },
    });
  }

  /** Every active gate operation a document is linked to, newest first. */
  private getTickets(document: DoneDocument): GateTicket[] {
    const tickets = new Map<string, GateTicket & { createdAt: Date }>();
    for (const { uuid, opNumber, status, clientPartner, createdAt } of [
      ...document.gateOperationLinks.map((l) => l.gateOperation),
      ...document.operationProducts.map((p) => p.gateOperation),
      ...document.gateOperations,
    ]) {
      tickets.set(uuid, {
        uuid,
        opNumber,
        status,
        clientPartner,
        createdAt,
      });
    }
    return Array.from(tickets.values()).sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  /**
   * Difference between ERP and gate quantity per done document and product,
   * spread over its stacks. `byLocation` is empty when no stack is known.
   */
  private collectAdjustments(
    documents: DoneDocument[],
    warehouseLocationIds: Set<number>,
  ) {
    const adjustments: {
      document: DoneDocument;
      inventoryId: number;
      erpQty: number;
      gateQty: number;
      adjustment: number;
      byLocation: Map<number, number>;
    }[] = [];

    for (const document of documents) {
      const docGateProducts = [
        ...document.operationProducts,
        ...document.gateOperations.flatMap((op) => op.products),
      ];

      // Same per-product view as getReconciliationDetail: first doc item of the product
      const seen = new Set<number>();
      for (const { inventoryId, productQty: erpQty } of document.items) {
        if (seen.has(inventoryId)) continue;
        seen.add(inventoryId);

        const gateProducts = docGateProducts.filter(
          (gp) => gp.inventoryId === inventoryId,
        );
        const isLinked =
          gateProducts.length > 0 || document.gateOperationLinks.length > 0;
        const gateQty = gateProducts.reduce((sum, gp) => sum + gp.quantity, 0);
        if (!isLinked || gateQty === erpQty) continue;

        const locQties = new Map<number, number>();
        for (const { locationId, quantity } of gateProducts) {
          if (!locationId) continue;
          locQties.set(locationId, (locQties.get(locationId) || 0) + quantity);
        }
        const base =
          locQties.size > 0
            ? locQties
            : this.getMoveLineLocations(
                document.pickingTypeCode,
                document.moveLines,
                inventoryId,
                (locId) => warehouseLocationIds.has(locId),
              );
        const adjustment =
          document.pickingTypeCode === 'incoming'
            ? gateQty - erpQty
            : erpQty - gateQty;
        adjustments.push({
          document,
          inventoryId,
          erpQty,
          gateQty,
          adjustment,
          byLocation: this.distributeAdjustment(
            adjustment,
            Array.from(base, ([id, qty]) => ({ id, qty })),
          ),
        });
      }
    }
    return adjustments;
  }

  /**
   * Per-location calculatedPhysical for every product in the warehouse, in a
   * fixed number of queries. Mirrors the location breakdown of
   * getReconciliationDetail (ERP qty + pending IN - pending OUT + distributed
   * adjustment) so Stock Opname can snapshot it without an N+1 per product.
   * Keep the two in sync if the reconciliation formula changes.
   *
   * @returns inventoryId -> (locationId -> calculatedPhysical)
   */
  async getLocationCalculatedPhysicalMap(
    warehouseId: number,
  ): Promise<Map<number, Map<number, number>>> {
    const [quants, contributingGateOps, completedDocs] = await Promise.all([
      this.prisma.quant.findMany({
        where: { location: { warehouseId } },
        select: { inventoryId: true, locationId: true, quantity: true },
      }),
      this.prisma.gateOperation.findMany({
        where: {
          warehouseId,
          status: { notIn: ['CANCELED', 'REJECTED'] },
          products: { some: PENDING_GATE_PRODUCT_WHERE },
        },
        select: {
          cardType: true,
          products: {
            where: PENDING_GATE_PRODUCT_WHERE,
            select: { inventoryId: true, locationId: true, quantity: true },
          },
        },
      }),
      this.findDoneDocuments(warehouseId),
    ]);
    const warehouseLocationIds = new Set(quants.map((q) => q.locationId));

    type LocAcc = {
      erpQty: number;
      pendingIncoming: number;
      pendingOutgoing: number;
      adjustmentQty: number;
    };
    const acc = new Map<number, Map<number, LocAcc>>();
    const getAcc = (invId: number, locId: number): LocAcc => {
      let byLoc = acc.get(invId);
      if (!byLoc) {
        byLoc = new Map();
        acc.set(invId, byLoc);
      }
      let entry = byLoc.get(locId);
      if (!entry) {
        entry = {
          erpQty: 0,
          pendingIncoming: 0,
          pendingOutgoing: 0,
          adjustmentQty: 0,
        };
        byLoc.set(locId, entry);
      }
      return entry;
    };

    for (const q of quants) {
      getAcc(q.inventoryId, q.locationId).erpQty += q.quantity;
    }

    for (const op of contributingGateOps) {
      for (const p of op.products) {
        if (!p.locationId) continue;
        const entry = getAcc(p.inventoryId, p.locationId);
        if (op.cardType === 'IN') {
          entry.pendingIncoming += p.quantity;
        } else {
          entry.pendingOutgoing += p.quantity;
        }
      }
    }

    for (const { inventoryId, byLocation } of this.collectAdjustments(
      completedDocs,
      warehouseLocationIds,
    )) {
      for (const [locId, qty] of byLocation) {
        getAcc(inventoryId, locId).adjustmentQty += qty;
      }
    }

    const result = new Map<number, Map<number, number>>();
    for (const [invId, byLoc] of acc.entries()) {
      const out = new Map<number, number>();
      for (const [locId, e] of byLoc.entries()) {
        out.set(
          locId,
          e.erpQty + (e.pendingIncoming - e.pendingOutgoing) + e.adjustmentQty,
        );
      }
      result.set(invId, out);
    }
    return result;
  }
}
