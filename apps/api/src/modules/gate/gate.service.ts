import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { buildFrontendUrl } from '@/core/utils/frontend-url.util';
import { PrismaService } from '../../core/prisma/prisma.service';
import { WarehouseContextService } from '../../core/warehouse-context/warehouse-context.service';
import { StorageService } from '../storage/storage.service';
import { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit-log/audit-log.service';
import * as QRCode from 'qrcode';
import type {
  CreateGateOperationInput,
  CreateGateVerificationInput,
} from '@bulog-wms/schema';
import { CardType, VerificationStatus } from '@prisma/client';
import PDFDocument from 'pdfkit';
import {
  getLocalStartOfDay,
  getLocalEndOfDay,
  formatDateInTimezone,
} from '@/core/utils/date';
import { getReconciledStockForQuants } from '@/core/utils/stock-reconciliation';
import {
  QTY_EPSILON,
  isSameUom,
  roundQty,
} from '@/modules/gate/gate-document-assignment.utils';
import * as fs from 'fs';
import * as path from 'path';

@Injectable()
export class GateService {
  private readonly logger = new Logger(GateService.name);
  private logoBufferCache: Buffer | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly warehouseContext: WarehouseContextService,
    private readonly storageService: StorageService,
    private readonly configService: ConfigService,
    private readonly auditLogService: AuditLogService,
  ) {}

  /**
   * Safe helper to read and cache the BULOG logo stored in the web public directory.
   * Falls back to drawing/rendering CSS logo box if missing.
   */
  async getLogoBuffer(): Promise<Buffer | null> {
    if (this.logoBufferCache) {
      return this.logoBufferCache;
    }
    try {
      const paths = [
        path.join(__dirname, '..', '..', 'assets', 'logo-bulog.png'),
        path.join(process.cwd(), 'src', 'assets', 'logo-bulog.png'),
        path.join(process.cwd(), 'dist', 'assets', 'logo-bulog.png'),
        path.join(
          process.cwd(),
          'apps',
          'api',
          'src',
          'assets',
          'logo-bulog.png',
        ),
        path.join(
          process.cwd(),
          'apps',
          'api',
          'dist',
          'assets',
          'logo-bulog.png',
        ),
      ];

      let resolvedPath = '';
      for (const p of paths) {
        if (fs.existsSync(p)) {
          resolvedPath = p;
          break;
        }
      }

      if (resolvedPath) {
        this.logoBufferCache = fs.readFileSync(resolvedPath);
        this.logger.log(`BULOG logo loaded from disk: ${resolvedPath}`);
        return this.logoBufferCache;
      }

      this.logger.warn(
        'BULOG logo file not found in API assets. Using vector fallback.',
      );
      return null;
    } catch (err: any) {
      this.logger.warn(
        `Failed to read BULOG logo: ${err.message}. Using vector fallback.`,
      );
      return null;
    }
  }

  /**
   * Helper to format double dates/times.
   */
  private getStartAndEndOfToday() {
    const timezone = this.warehouseContext.getTimezone();
    const todayStr = formatDateInTimezone(new Date(), timezone);
    const start = getLocalStartOfDay(todayStr, timezone);
    const end = getLocalEndOfDay(todayStr, timezone);
    return { start, end };
  }

  /**
   * Helper to generate unique sequential gate operation number.
   * Format: GO-YYYYMMDD-XXXX
   */
  private async generateOpNumber(tx: any, cardType: CardType): Promise<string> {
    const lockId = cardType === CardType.IN ? 10001 : 10002;
    await tx.$queryRawUnsafe(
      `SELECT 1 FROM (SELECT pg_advisory_xact_lock(${lockId})) AS lock`,
    );

    const timezone = this.warehouseContext.getTimezone();
    const today = new Date();
    const todayStr = formatDateInTimezone(today, timezone);
    const [year, month, day] = todayStr.split('-');

    // Continue from the highest number issued for this date. The operation date
    // is editable, so createdAt does not tell which numbers are taken.
    const lastOp = await tx.gateOperation.findFirst({
      where: {
        opNumber: {
          startsWith: `${cardType}-`,
          endsWith: `/${day}/${month}/${year}`,
        },
      },
      orderBy: { opNumber: 'desc' },
      select: { opNumber: true },
    });

    let lastSeq = 0;
    if (lastOp && lastOp.opNumber) {
      const match = lastOp.opNumber.match(/^(?:IN|OUT)-(\d+)\//);
      if (match) {
        lastSeq = parseInt(match[1], 10);
      }
    }

    const nextSeq = String(lastSeq + 1).padStart(6, '0');
    return `${cardType}-${nextSeq}/${day}/${month}/${year}`;
  }

  /**
   * Create a new gate operation.
   */
  async createGateOperation(
    createdByUserId: number,
    body: CreateGateOperationInput,
  ) {
    const warehouseId = this.warehouseContext.getWarehouseId();
    if (!warehouseId) {
      throw new BadRequestException(
        'Konteks warehouse (header x-warehouse-id) diperlukan.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      // 1. Generate sequential number
      const opNumber = await this.generateOpNumber(tx, body.cardType);

      // Collect all docRef IDs
      const rawDocRefIds: number[] = [];
      if (
        Array.isArray((body as any).documentReferenceIds) &&
        (body as any).documentReferenceIds.length > 0
      ) {
        rawDocRefIds.push(...(body as any).documentReferenceIds);
      } else if ((body as any).documentReferenceId) {
        rawDocRefIds.push((body as any).documentReferenceId);
      }
      const docRefIds = Array.from(
        new Set(rawDocRefIds.filter((id) => typeof id === 'number' && id > 0)),
      );
      const primaryDocRefId = docRefIds.length > 0 ? docRefIds[0] : null;

      // 2. Create Gate Operation
      const gateOperation = await tx.gateOperation.create({
        data: {
          opNumber,
          cardType: body.cardType,
          driverName: body.driverName,
          licensePlate: body.licensePlate.toUpperCase(),
          clientPartner: body.clientPartner || null,
          driverPhone: body.driverPhone || null,
          notes: body.notes,
          status: 'PENDING',
          warehouseId,
          createdByUserId,
          documentReferenceId: primaryDocRefId,
        },
      });

      // 3. Create junction links for attached document references
      if (docRefIds.length > 0) {
        for (const docId of docRefIds) {
          await tx.gateOperationDocumentReference.create({
            data: {
              gateOperationId: gateOperation.id,
              documentReferenceId: docId,
            },
          });
        }
      }

      // 4. Update attachments association
      if (body.attachmentPaths && body.attachmentPaths.length > 0) {
        await tx.fileAttachment.updateMany({
          where: { filePath: { in: body.attachmentPaths } },
          data: { gateOperationId: gateOperation.id },
        });
      }

      // 5. Create products associated if any
      if (body.products && body.products.length > 0) {
        // Concurrency Lock: Lock DocumentReference rows
        if (docRefIds.length > 0) {
          await tx.$queryRawUnsafe(
            'SELECT id FROM "DocumentReference" WHERE id = ANY($1::int[]) FOR UPDATE',
            docRefIds,
          );
        }

        // Products without an explicit document stay unallocated; they are
        // allocated to the attached documents after all lines are created.
        const productsWithDocRef = body.products.map((prod) => {
          const assignedDocId =
            prod.documentReferenceId && docRefIds.includes(prod.documentReferenceId)
              ? prod.documentReferenceId
              : null;
          return { ...prod, assignedDocId };
        });

        // Group products by assigned document reference and validate limits
        const docGroupedProducts: Record<
          number,
          Array<{ productId: number; quantity: number }>
        > = {};
        for (const p of productsWithDocRef) {
          if (p.assignedDocId) {
            if (!docGroupedProducts[p.assignedDocId]) {
              docGroupedProducts[p.assignedDocId] = [];
            }
            docGroupedProducts[p.assignedDocId].push({
              productId: p.productId,
              quantity: p.quantity,
            });
          }
        }

        for (const [docIdStr, prods] of Object.entries(docGroupedProducts)) {
          await this.validateDocumentReferenceLimits(
            tx,
            parseInt(docIdStr, 10),
            prods,
          );
        }

        for (const prod of productsWithDocRef) {
          // Validate stack/quant quantity limits
          await this.validateStackQuantity(
            tx,
            body.cardType,
            prod.productId,
            prod.quantity,
            prod.quantId,
            prod.locationId,
          );

          await tx.gateOperationProduct.create({
            data: {
              gateOperationId: gateOperation.id,
              inventoryId: prod.productId,
              quantity: prod.quantity,
              quantId: prod.quantId || null,
              locationId: prod.locationId || null,
              documentReferenceId: prod.assignedDocId || null,
            },
          });

          if (prod.quantId && prod.quantId !== null) {
            await this.reserveQuantStock(
              tx,
              body.cardType,
              prod.quantId,
              prod.quantity,
            );
          }
        }

        for (const docId of docRefIds) {
          await this.allocateDocumentReference(tx, gateOperation.id, docId);
        }
      }

      return { uuid: gateOperation.uuid };
    });
  }

  /**
   * Find list of gate operations for the active warehouse context.
   */
  async getGateOperations(query: {
    search?: string;
    cardType?: string;
    status?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
    sortOrder?: 'asc' | 'desc';
  }) {
    const warehouseId = this.warehouseContext.getWarehouseId();
    if (!warehouseId) {
      throw new BadRequestException(
        'Konteks warehouse (header x-warehouse-id) diperlukan.',
      );
    }

    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const where: any = {
      warehouseId,
    };

    if (query.startDate || query.endDate) {
      const timezone = this.warehouseContext.getTimezone();
      const createdAtFilter: any = {};
      if (query.startDate) {
        createdAtFilter.gte = getLocalStartOfDay(query.startDate, timezone);
      }
      if (query.endDate) {
        createdAtFilter.lte = getLocalEndOfDay(query.endDate, timezone);
      }
      where.createdAt = createdAtFilter;
    }

    if (query.search) {
      where.OR = [
        { opNumber: { contains: query.search, mode: 'insensitive' } },
        { driverName: { contains: query.search, mode: 'insensitive' } },
        { licensePlate: { contains: query.search, mode: 'insensitive' } },
        {
          documentReference: {
            OR: [
              {
                documentNumber: { contains: query.search, mode: 'insensitive' },
              },
              { origin: { contains: query.search, mode: 'insensitive' } },
              { partnerName: { contains: query.search, mode: 'insensitive' } },
            ],
          },
        },
        {
          documentReferences: {
            some: {
              documentReference: {
                OR: [
                  {
                    documentNumber: { contains: query.search, mode: 'insensitive' },
                  },
                  { origin: { contains: query.search, mode: 'insensitive' } },
                  { partnerName: { contains: query.search, mode: 'insensitive' } },
                ],
              },
            },
          },
        },
      ];
    }

    if (query.cardType) {
      where.cardType = query.cardType as CardType;
    }

    if (query.status) {
      if (query.status.includes(',')) {
        where.status = { in: query.status.split(',') as VerificationStatus[] };
      } else {
        where.status = query.status as VerificationStatus;
      }
    }

    const [total, items] = await Promise.all([
      this.prisma.gateOperation.count({ where }),
      this.prisma.gateOperation.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: query.sortOrder || 'desc' },
        include: {
          attachments: true,
          documentReference: {
            include: { items: true },
          },
          documentReferences: {
            include: {
              documentReference: {
                include: { items: true },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
          products: {
            include: {
              inventory: true,
              quant: true,
              location: true,
              documentReference: true,
            },
          },
          createdByUser: {
            select: { name: true, email: true },
          },
          verifiedBy: {
            select: { name: true, email: true },
          },
        },
      }),
    ]);

    const enrichedItems: any[] = items.map((item: any) => {
      const mapped = this.mapOperationUrls(item);
      const attachedDocs =
        item.documentReferences && item.documentReferences.length > 0
          ? item.documentReferences
              .map((r: any) => r.documentReference)
              .filter(Boolean)
          : item.documentReference
            ? [item.documentReference]
            : [];
      mapped.documentReferences = attachedDocs;
      mapped.documentReference =
        attachedDocs[0] || item.documentReference || null;
      return mapped;
    });

    return {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      items: enrichedItems,
    };
  }

  /**
   * Get single gate operation details.
   */
  async getGateOperationByUuid(uuid: string) {
    const item = await this.prisma.gateOperation.findUnique({
      where: { uuid },
      include: {
        attachments: true,
        documentReference: {
          include: { items: true },
        },
        documentReferences: {
          include: {
            documentReference: {
              include: { items: true },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
        createdByUser: {
          select: { name: true, email: true },
        },
        products: {
          include: {
            inventory: true,
            quant: true,
            location: true,
            documentReference: true,
          },
        },
        verifiedBy: {
          select: { name: true, email: true },
        },
      },
    });

    if (!item) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }

    const attachedDocRefs: any[] = [];
    if (item.documentReferences && item.documentReferences.length > 0) {
      attachedDocRefs.push(
        ...item.documentReferences
          .map((link: any) => link.documentReference)
          .filter(Boolean),
      );
    } else if (item.documentReference) {
      attachedDocRefs.push(item.documentReference);
    }

    const computedDocRefs = await Promise.all(
      attachedDocRefs.map(async (doc: any) => {
        const referenceQty = doc.items
          ? doc.items.reduce(
              (sum: number, it: any) =>
                sum + (it.productQty || it.quantity || 0),
              0,
            )
          : doc.totalQuantity || 0;

        const otherOps = await this.prisma.gateOperation.findMany({
          where: {
            OR: [
              {
                documentReferences: {
                  some: { documentReferenceId: doc.id },
                },
              },
              { documentReferenceId: doc.id },
            ],
            uuid: { not: item.uuid },
          },
          include: {
            products: {
              where: { documentReferenceId: doc.id },
              include: { inventory: true },
            },
          },
          orderBy: { createdAt: 'desc' },
        });

        const docItemsSummary = await Promise.all(
          (doc.items || []).map(async (docItem: any) => {
            // Unallocated lines (documentReferenceId = null) are not realization of any document
            const aggregate = await this.prisma.gateOperationProduct.aggregate({
              where: {
                inventoryId: docItem.inventoryId,
                documentReferenceId: doc.id,
                gateOperation: {
                  status: { notIn: ['CANCELED', 'REJECTED'] },
                },
              },
              _sum: { quantity: true },
            });

            const erpQty = docItem.productQty || docItem.quantity || 0;
            const totalRealized = aggregate._sum.quantity || 0;
            const remainingQty = Math.max(0, erpQty - totalRealized);

            const inventory = await this.prisma.inventory.findUnique({
              where: { id: docItem.inventoryId },
              select: { sku: true },
            });

            let status = 'PENDING';
            if (totalRealized >= erpQty) {
              status = 'COMPLETED';
            } else if (totalRealized > 0) {
              status = 'PARTIAL';
            }

            return {
              productId: docItem.inventoryId,
              productName: docItem.productName,
              sku: inventory?.sku || docItem.analyticAccountName || '',
              uom: docItem.uom,
              erpQty,
              realizedQty: totalRealized,
              remainingQty,
              status,
            };
          }),
        );

        const docRealizedQty = docItemsSummary.reduce(
          (sum: number, it: any) => sum + it.realizedQty,
          0,
        );
        const docRemainingQty = Math.max(0, referenceQty - docRealizedQty);
        let docStatus = 'PENDING';
        if (docRealizedQty >= referenceQty && referenceQty > 0) {
          docStatus = 'COMPLETED';
        } else if (docRealizedQty > 0) {
          docStatus = 'PARTIAL';
        }

        return {
          ...this.mapOperationUrls(doc),
          referenceQty,
          realizedQty: docRealizedQty,
          remainingQty: docRemainingQty,
          status: docStatus,
          summary: docItemsSummary,
          otherOperations: otherOps.map((op: any) =>
            this.mapOperationUrls(op),
          ),
        };
      }),
    );

    const totalReferenceQty = computedDocRefs.reduce(
      (sum, d) => sum + d.referenceQty,
      0,
    );
    const totalRealizedQty = computedDocRefs.reduce(
      (sum, d) => sum + d.realizedQty,
      0,
    );
    const totalRemainingQty = Math.max(0, totalReferenceQty - totalRealizedQty);

    const resultObj = this.mapOperationUrls(item);
    if (resultObj) {
      resultObj.documentReferences = computedDocRefs;
      resultObj.documentReference = computedDocRefs[0] || null;
      resultObj.totalReferenceQty = totalReferenceQty;
      resultObj.totalRealizedQty = totalRealizedQty;
      resultObj.totalRemainingQty = totalRemainingQty;
      resultObj.allocationSummary = this.buildAllocationSummary(item.products);
      resultObj.documentHistory = computedDocRefs[0]
        ? {
            summary: computedDocRefs[0].summary,
            otherOperations: computedDocRefs[0].otherOperations,
          }
        : null;
    }
    return resultObj;
  }

  /**
   * Get unique driver details and license plates from document reference and gate operations history for a client partner.
   */
  async getClientHistory(warehouseId: number, clientPartner: string) {
    if (!clientPartner) {
      return [];
    }

    // 1. Query DocumentReference history for this partner
    const erpDocs = await this.prisma.documentReference.findMany({
      where: {
        warehouseId,
        partnerName: clientPartner,
      },
      select: {
        driver: true,
        plateNumber: true,
      },
    });

    // 2. Query GateOperation history for this partner
    const gateOps = await this.prisma.gateOperation.findMany({
      where: {
        warehouseId,
        clientPartner,
      },
      select: {
        driverName: true,
        licensePlate: true,
        driverPhone: true,
      },
    });

    // 3. Merge and deduplicate
    const historyMap = new Map<
      string,
      { licensePlate: string; driverName: string; driverPhone: string }
    >();

    for (const doc of erpDocs) {
      if (!doc.driver && !doc.plateNumber) continue;
      const plate = (doc.plateNumber || '').toUpperCase();
      const driver = doc.driver || '';
      const key = `${plate}_${driver.toLowerCase()}`;
      if (!historyMap.has(key)) {
        historyMap.set(key, {
          licensePlate: plate,
          driverName: driver,
          driverPhone: '',
        });
      }
    }

    for (const op of gateOps) {
      if (!op.driverName && !op.licensePlate) continue;
      const plate = (op.licensePlate || '').toUpperCase();
      const driver = op.driverName || '';
      const key = `${plate}_${driver.toLowerCase()}`;
      const existing = historyMap.get(key);
      if (existing) {
        if (op.driverPhone && !existing.driverPhone) {
          existing.driverPhone = op.driverPhone;
        }
      } else {
        historyMap.set(key, {
          licensePlate: plate,
          driverName: driver,
          driverPhone: op.driverPhone || '',
        });
      }
    }

    return Array.from(historyMap.values());
  }

  /**
   * Helper to recalculate GateOperation status and synchronization properties.
   */
  private async updateGateStatusAndRealisasi(tx: any, gateOperationId: number) {
    const gateOperation = await tx.gateOperation.findUnique({
      where: { id: gateOperationId },
    });

    if (!gateOperation) return;

    if (
      gateOperation.status === 'VERIFIED' ||
      gateOperation.status === 'CANCELED'
    ) {
      return;
    }

    // 1. Get all Gate Operation Products
    const operationProducts = await tx.gateOperationProduct.findMany({
      where: { gateOperationId },
    });

    // 2. Sum up gate operation products total quantity
    const totalGateQty = operationProducts.reduce(
      (sum: number, p: any) => sum + p.quantity,
      0,
    );

    // Status gate operation Partial & Completed have been removed.
    // Status remains PENDING during cargo updates and verification.
  }

  /**
   * Verify/Audit a gate operation.
   */
  async verifyGateOperation(
    uuid: string,
    verifiedById: number,
    body: CreateGateVerificationInput,
  ) {
    const gateOperation = await this.prisma.gateOperation.findUnique({
      where: { uuid },
    });

    if (!gateOperation) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }

    if (
      gateOperation.status === 'VERIFIED' ||
      gateOperation.status === 'CANCELED'
    ) {
      throw new BadRequestException(
        'Operasi gerbang sudah final (VERIFIED/CANCELED) dan tidak dapat diubah.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      // Handle Document Reference Update if provided
      let newDocRefIds: number[] | null = null;
      if (
        Array.isArray((body as any).documentReferenceIds) &&
        (body as any).documentReferenceIds.length > 0
      ) {
        newDocRefIds = Array.from(
          new Set(
            (body as any).documentReferenceIds.filter(
              (id: any) => typeof id === 'number' && id > 0,
            ),
          ),
        );
      } else if ((body as any).documentReferenceId !== undefined) {
        newDocRefIds = (body as any).documentReferenceId
          ? [(body as any).documentReferenceId]
          : [];
      }

      if (newDocRefIds !== null) {
        const existingLinks =
          await tx.gateOperationDocumentReference.findMany({
            where: { gateOperationId: gateOperation.id },
          });
        const existingDocIds = existingLinks.map(
          (l: any) => l.documentReferenceId,
        );
        if (existingDocIds.length === 0 && gateOperation.documentReferenceId) {
          existingDocIds.push(gateOperation.documentReferenceId);
        }

        const removedDocIds = existingDocIds.filter(
          (id: number) => !newDocRefIds!.includes(id),
        );

        if (removedDocIds.length > 0) {
          for (const docId of removedDocIds) {
            await this.releaseDocumentReferenceAllocation(
              tx,
              gateOperation.id,
              docId,
            );
          }

          await tx.gateOperationDocumentReference.deleteMany({
            where: {
              gateOperationId: gateOperation.id,
              documentReferenceId: { in: removedDocIds },
            },
          });
        }

        const existingSet = new Set(existingDocIds);
        for (const docId of newDocRefIds) {
          if (!existingSet.has(docId)) {
            await tx.gateOperationDocumentReference.create({
              data: {
                gateOperationId: gateOperation.id,
                documentReferenceId: docId,
              },
            });
            await this.allocateDocumentReference(tx, gateOperation.id, docId);
          }
        }

        await tx.gateOperation.update({
          where: { id: gateOperation.id },
          data: {
            documentReferenceId: newDocRefIds[0] || null,
          },
        });
      }

      // Update attachments for verification
      if (body.attachmentPaths !== undefined) {
        if (body.attachmentPaths.length > 0) {
          await tx.fileAttachment.updateMany({
            where: { filePath: { in: body.attachmentPaths } },
            data: { gateOperationId: gateOperation.id },
          });
        }
        await tx.fileAttachment.updateMany({
          where: {
            gateOperationId: gateOperation.id,
            filePath: { notIn: body.attachmentPaths },
          },
          data: { gateOperationId: null },
        });
      }

      // Save verification products details directly to GateOperationProduct
      if (body.products && body.products.length > 0) {
        for (const prod of body.products) {
          await this.validateStackQuantity(
            tx,
            gateOperation.cardType,
            prod.productId,
            prod.quantity,
            prod.quantId,
            prod.locationId,
            gateOperation.id,
          );

          // Find the existing line. A product can have several lines (one per
          // stack/document allocation), so match on all identifying fields when given.
          const existingOpProd = await tx.gateOperationProduct.findFirst({
            where: {
              gateOperationId: gateOperation.id,
              inventoryId: prod.productId,
              ...(prod.documentReferenceId !== undefined
                ? {
                    documentReferenceId: prod.documentReferenceId ?? null,
                    quantId: prod.quantId ?? null,
                    locationId: prod.locationId ?? null,
                  }
                : {}),
            },
            orderBy: { id: 'asc' },
          });

          if (existingOpProd) {
            await tx.gateOperationProduct.update({
              where: { id: existingOpProd.id },
              data: {
                quantity: prod.quantity,
                quantId: prod.quantId || null,
                locationId: prod.locationId || null,
              },
            });
          }
        }
      }

      // Recalculate status and references list
      await this.updateGateStatusAndRealisasi(tx, gateOperation.id);

      const result = await tx.gateOperation.findUnique({
        where: { id: gateOperation.id },
        include: {
          attachments: true,
          verifiedBy: {
            select: { name: true, email: true },
          },
          products: {
            include: {
              inventory: true,
              quant: true,
              location: true,
            },
          },
        },
      });
      return this.mapOperationUrls(result);
    });
  }

  /**
   * Cancel a gate verification manually.
   */
  async cancelGateVerification(uuid: string, verifiedById: number) {
    const gateOperation = await this.prisma.gateOperation.findUnique({
      where: { uuid },
      include: {
        products: true,
      },
    });

    if (!gateOperation) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }

    return this.prisma.$transaction(async (tx) => {
      const prevStatus = gateOperation.status;

      await tx.gateOperation.update({
        where: { id: gateOperation.id },
        data: {
          status: 'CANCELED',
          verifiedById,
          verifiedAt: new Date(),
          verificationNotes: 'Dibatalkan oleh Admin',
        },
      });

      // Release Reservations
      if (prevStatus !== 'CANCELED' && prevStatus !== 'VERIFIED') {
        for (const p of gateOperation.products) {
          if (p.quantId) {
            await this.releaseQuantStock(
              tx,
              gateOperation.cardType,
              p.quantId,
              p.quantity,
            );
          }
        }
      }

      const result = await tx.gateOperation.findUnique({
        where: { id: gateOperation.id },
        include: {
          attachments: true,
          products: {
            include: {
              inventory: true,
              quant: true,
              location: true,
            },
          },
        },
      });
      return this.mapOperationUrls(result);
    });
  }

  /**
   * Update verification notes and attachments independently.
   */
  async updateNotesAttachments(
    uuid: string,
    verifiedById: number,
    body: { notes?: string; attachmentPaths?: string[] },
  ) {
    const gateOperation = await this.prisma.gateOperation.findUnique({
      where: { uuid },
    });

    if (!gateOperation) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }

    if (
      gateOperation.status === 'VERIFIED' ||
      gateOperation.status === 'CANCELED'
    ) {
      throw new BadRequestException(
        'Operasi gerbang sudah final/selesai dan catatan tidak dapat diubah.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      // Update gate operation verification notes
      await tx.gateOperation.update({
        where: { id: gateOperation.id },
        data: {
          verificationNotes: body.notes !== undefined ? body.notes : undefined,
          verifiedById,
          verifiedAt: new Date(),
        },
      });

      if (body.attachmentPaths !== undefined) {
        // Link new attachments
        if (body.attachmentPaths.length > 0) {
          await tx.fileAttachment.updateMany({
            where: { filePath: { in: body.attachmentPaths } },
            data: { gateOperationId: gateOperation.id },
          });
        }

        // Unlink removed attachments
        await tx.fileAttachment.updateMany({
          where: {
            gateOperationId: gateOperation.id,
            filePath: { notIn: body.attachmentPaths },
          },
          data: { gateOperationId: null },
        });
      }

      const result = await tx.gateOperation.findUnique({
        where: { id: gateOperation.id },
        include: {
          attachments: true,
          verifiedBy: {
            select: { name: true, email: true },
          },
          products: {
            include: {
              inventory: true,
              quant: true,
              location: true,
            },
          },
        },
      });
      return this.mapOperationUrls(result);
    });
  }

  /**
   * Confirm a gate verification manually (VERIFIED status).
   */
  async confirmGateVerification(uuid: string, verifiedById: number) {
    const gateOperation = await this.prisma.gateOperation.findUnique({
      where: { uuid },
      include: {
        products: true,
      },
    });

    if (!gateOperation) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }

    if (gateOperation.status === 'VERIFIED') {
      throw new BadRequestException(
        'Operasi gerbang sudah dalam status VERIFIED.',
      );
    }

    if (gateOperation.status === 'CANCELED') {
      throw new BadRequestException('Operasi gerbang sudah dibatalkan.');
    }

    // Enforce all items have location & stack selected before Confirming
    for (const prod of gateOperation.products) {
      if (!prod.locationId || !prod.quantId) {
        throw new BadRequestException(
          `Semua barang muatan harus memiliki lokasi dan tumpukan (stack) yang dipilih sebelum konfirmasi.`,
        );
      }
    }

    return this.prisma.$transaction(async (tx) => {
      // Lock attached document references for consistency
      const junctionRefs = await tx.gateOperationDocumentReference.findMany({
        where: { gateOperationId: gateOperation.id },
      });
      const docIds = new Set<number>();
      junctionRefs.forEach((r: any) => docIds.add(r.documentReferenceId));
      if (gateOperation.documentReferenceId) {
        docIds.add(gateOperation.documentReferenceId);
      }

      if (docIds.size > 0) {
        const sortedDocIds = Array.from(docIds).sort((a: number, b: number) => a - b);
        for (const dId of sortedDocIds) {
          await tx.$queryRaw`SELECT id FROM "DocumentReference" WHERE id = ${dId} FOR UPDATE`;
        }
      }

      await tx.gateOperation.update({
        where: { id: gateOperation.id },
        data: {
          status: 'VERIFIED',
          verifiedById,
          verifiedAt: new Date(),
        },
      });

      // Process stock reduction on confirmation
      await this.processStockReductionOnCompletion(tx, gateOperation.id);

      const result = await tx.gateOperation.findUnique({
        where: { id: gateOperation.id },
        include: {
          attachments: true,
          products: {
            include: {
              inventory: true,
              quant: true,
              location: true,
            },
          },
        },
      });
      return this.mapOperationUrls(result);
    });
  }

  /**
   * Map database file paths to accessible public storage URLs.
   */
  private mapOperationUrls(item: any) {
    if (!item) return null;

    const mapped = { ...item };

    if (mapped.attachments && Array.isArray(mapped.attachments)) {
      mapped.attachments = mapped.attachments.map((attach: any) => ({
        ...attach,
        url: this.storageService.getFilePublicUrl(attach.filePath),
      }));
    }

    return this.stripIdField(mapped);
  }

  private stripIdField(obj: any): any {
    if (obj === null || obj === undefined) return obj;
    if (obj instanceof Date) return obj;
    if (Array.isArray(obj)) {
      return obj.map((item) => this.stripIdField(item));
    }
    if (typeof obj === 'object') {
      // Retain 'id' for Inventory, GateOperationProduct, and DocumentReference because they are needed as references in the frontend/API
      const isProduct = 'sku' in obj && 'name' in obj;
      const isGateOpProduct = 'gateOperationId' in obj && 'inventoryId' in obj;
      const isDocRef = 'documentNumber' in obj && 'pickingTypeCode' in obj;

      const newObj: any = {};
      for (const key of Object.keys(obj)) {
        if (key === 'id' && !isProduct && !isGateOpProduct && !isDocRef) continue;
        newObj[key] = this.stripIdField(obj[key]);
      }
      return newObj;
    }
    return obj;
  }

  private async validateDocumentReferenceLimits(
    tx: any,
    documentReferenceId: number,
    products: { productId: number; quantity: number }[],
    excludeGateOperationId?: number,
    excludeCargoItemId?: number,
  ) {
    // Concurrency lock on document reference
    await tx.$queryRawUnsafe(
      'SELECT id FROM "DocumentReference" WHERE id = $1 FOR UPDATE',
      documentReferenceId,
    );

    for (const prod of products) {
      const docItem = await tx.documentReferenceItem.findFirst({
        where: {
          documentReferenceId,
          inventoryId: prod.productId,
        },
      });

      if (!docItem) {
        throw new BadRequestException(
          `Produk dengan ID ${prod.productId} tidak terdaftar pada dokumen referensi ERP yang dipilih.`,
        );
      }

      const erpQty = docItem.productQty || docItem.quantity || 0;

      // Sum of quantity in OTHER gate operations
      const otherOpsAggregate = await tx.gateOperationProduct.aggregate({
        where: {
          inventoryId: prod.productId,
          documentReferenceId,
          gateOperation: {
            id: excludeGateOperationId
              ? { not: excludeGateOperationId }
              : undefined,
            status: {
              notIn: ['CANCELED', 'REJECTED'],
            },
          },
        },
        _sum: {
          quantity: true,
        },
      });

      const otherOpsQty = otherOpsAggregate._sum.quantity || 0;

      // Sum of quantity in the CURRENT gate operation for this specific document reference
      let currentOpQty = 0;
      if (excludeGateOperationId) {
        const currentOpProducts = await tx.gateOperationProduct.findMany({
          where: {
            gateOperationId: excludeGateOperationId,
            inventoryId: prod.productId,
            id: excludeCargoItemId ? { not: excludeCargoItemId } : undefined,
            documentReferenceId,
          },
        });
        currentOpQty = currentOpProducts.reduce(
          (sum: number, p: any) => sum + p.quantity,
          0,
        );
      }

      const totalQty = otherOpsQty + currentOpQty + prod.quantity;

      if (totalQty > erpQty) {
        const remainingQty = Math.max(0, erpQty - otherOpsQty - currentOpQty);
        throw new BadRequestException(
          `Kuantitas barang (${prod.quantity} ${docItem.uom}) melebihi sisa kuantitas pada dokumen ERP untuk ${docItem.productName} (Sisa: ${remainingQty} ${docItem.uom}).`,
        );
      }
    }
  }

  async addCargoItem(
    operationUuid: string,
    body: {
      productId: number;
      quantity: number;
      notes?: string;
      quantId?: number | null;
      locationId?: number | null;
      documentReferenceId?: number | null;
    },
  ) {
    const { productId, quantity, notes, quantId, locationId } = body;
    if (quantity <= 0) {
      throw new BadRequestException('Quantity harus lebih besar dari 0');
    }

    return this.prisma.$transaction(async (tx) => {
      // Find the gate operation
      const gateOperation = await tx.gateOperation.findUnique({
        where: { uuid: operationUuid },
        include: {
          documentReferences: true,
        },
      });

      if (!gateOperation) {
        throw new NotFoundException('Gate operation tidak ditemukan');
      }

      if (
        gateOperation.status === 'VERIFIED' ||
        gateOperation.status === 'CANCELED'
      ) {
        throw new BadRequestException(
          'Operasi gerbang sudah final (VERIFIED/CANCELED) dan tidak dapat diubah.',
        );
      }

      // Check if product exists in Inventory
      const product = await tx.inventory.findUnique({
        where: { id: productId },
      });
      if (!product) {
        throw new NotFoundException('Produk tidak ditemukan');
      }

      // Determine attached document IDs
      const attachedDocIds = gateOperation.documentReferences.map(
        (l: any) => l.documentReferenceId,
      );
      if (attachedDocIds.length === 0 && gateOperation.documentReferenceId) {
        attachedDocIds.push(gateOperation.documentReferenceId);
      }

      let targetDocId = body.documentReferenceId || null;
      if (targetDocId) {
        if (!attachedDocIds.includes(targetDocId)) {
          throw new BadRequestException(
            'Dokumen referensi tidak terhubung dengan operasi gerbang ini.',
          );
        }
      } else if (attachedDocIds.length === 1) {
        targetDocId = attachedDocIds[0];
      } else if (attachedDocIds.length > 1) {
        // Look up which attached document has this productId
        const matchingDocItems = await tx.documentReferenceItem.findMany({
          where: {
            documentReferenceId: { in: attachedDocIds },
            inventoryId: productId,
          },
        });
        const matchIds = Array.from(
          new Set(matchingDocItems.map((m: any) => m.documentReferenceId)),
        );
        if (matchIds.length === 1) {
          targetDocId = matchIds[0];
        } else if (matchIds.length > 1) {
          throw new BadRequestException(
            'Produk terdapat pada beberapa dokumen referensi. Harap pilih dokumen referensi yang sesuai.',
          );
        }
      }

      // Validate stack/quant quantity limits
      await this.validateStackQuantity(
        tx,
        gateOperation.cardType,
        productId,
        quantity,
        quantId,
        locationId,
      );

      // Validate document reference limits if linked
      if (targetDocId) {
        await this.validateDocumentReferenceLimits(
          tx,
          targetDocId,
          [{ productId, quantity }],
          gateOperation.id,
        );
      }

      // Check if product is already added in this gate operation for the same quant, location, and docRef
      const existing = await tx.gateOperationProduct.findFirst({
        where: {
          gateOperationId: gateOperation.id,
          inventoryId: productId,
          quantId: quantId || null,
          locationId: locationId || null,
          documentReferenceId: targetDocId || null,
        },
      });
      if (existing) {
        throw new BadRequestException(
          'Barang muatan dengan tumpukan/lokasi ini sudah terdaftar.',
        );
      }

      // Create GateOperationProduct
      const cargoItem = await tx.gateOperationProduct.create({
        data: {
          gateOperationId: gateOperation.id,
          inventoryId: productId,
          quantity,
          notes: notes || null,
          quantId: quantId || null,
          locationId: locationId || null,
          documentReferenceId: targetDocId || null,
        },
        include: {
          inventory: true,
          quant: true,
          location: true,
          documentReference: true,
        },
      });

      if (quantId && quantId !== null) {
        await this.reserveQuantStock(
          tx,
          gateOperation.cardType,
          quantId,
          quantity,
        );
      }

      // Recalculate status and totals
      await this.updateGateStatusAndRealisasi(tx, gateOperation.id);

      return this.stripIdField(cargoItem);
    });
  }

  async deleteCargoItem(gateOperationProductUuid: string) {
    return this.prisma.$transaction(async (tx) => {
      // Find the cargo item
      const cargoItem = await tx.gateOperationProduct.findUnique({
        where: { uuid: gateOperationProductUuid },
        include: {
          inventory: true,
          gateOperation: true,
        },
      });

      if (!cargoItem) {
        throw new NotFoundException('Barang muatan tidak ditemukan');
      }

      const gateOperation = cargoItem.gateOperation;
      if (
        gateOperation.status === 'VERIFIED' ||
        gateOperation.status === 'CANCELED'
      ) {
        throw new BadRequestException(
          'Operasi gerbang sudah final (VERIFIED/CANCELED) dan tidak dapat diubah.',
        );
      }

      // Delete the cargo item (associated references are deleted via cascade)
      await tx.gateOperationProduct.delete({
        where: { id: cargoItem.id },
      });

      if (cargoItem.quantId) {
        await this.releaseQuantStock(
          tx,
          gateOperation.cardType,
          cargoItem.quantId,
          cargoItem.quantity,
        );
      }

      // Recalculate status and totals
      await this.updateGateStatusAndRealisasi(tx, gateOperation.id);

      return {
        success: true,
        message: 'Barang muatan berhasil dihapus',
        deletedItem: this.stripIdField(cargoItem),
      };
    });
  }

  async updateCargoItem(
    cargoItemUuid: string,
    body: {
      quantId?: number | null;
      locationId?: number | null;
      quantity?: number;
      documentReferenceId?: number | null;
    },
  ) {
    const { quantId, locationId, quantity, documentReferenceId } = body;

    return this.prisma.$transaction(async (tx) => {
      // Find the cargo item
      const cargoItem = await tx.gateOperationProduct.findUnique({
        where: { uuid: cargoItemUuid },
        include: {
          inventory: true,
          gateOperation: {
            include: {
              documentReferences: true,
            },
          },
        },
      });

      if (!cargoItem) {
        throw new NotFoundException('Barang muatan tidak ditemukan');
      }

      const gateOperation = cargoItem.gateOperation;
      if (gateOperation.warehouseId !== this.warehouseContext.getWarehouseId()) {
        throw new NotFoundException('Barang muatan tidak ditemukan');
      }
      if (
        gateOperation.status === 'VERIFIED' ||
        gateOperation.status === 'CANCELED'
      ) {
        throw new BadRequestException(
          'Operasi gerbang sudah final (VERIFIED/CANCELED) dan tidak dapat diubah.',
        );
      }

      const targetQuantity =
        quantity !== undefined ? quantity : cargoItem.quantity;

      if (!Number.isFinite(targetQuantity) || targetQuantity <= 0) {
        throw new BadRequestException('Quantity harus lebih besar dari 0');
      }

      // 1. Release previous stock reservation if there was one
      if (cargoItem.quantId) {
        await this.releaseQuantStock(
          tx,
          gateOperation.cardType,
          cargoItem.quantId,
          cargoItem.quantity,
        );
      }

      // 2. Validate stack/quant quantity limits for new location/quant and quantity
      await this.validateStackQuantity(
        tx,
        gateOperation.cardType,
        cargoItem.inventoryId,
        targetQuantity,
        // A quantity-only edit keeps the stack; check it when more is taken
        quantId === undefined && targetQuantity > cargoItem.quantity
          ? cargoItem.quantId
          : quantId,
        locationId,
        gateOperation.id,
      );

      // 3. Validate document reference limits if linked
      // A line without documentReferenceId is unallocated quantity; it must not
      // be implicitly attributed to the primary document.
      const targetDocId =
        documentReferenceId !== undefined
          ? documentReferenceId
          : cargoItem.documentReferenceId;

      if (targetDocId) {
        await this.validateDocumentReferenceLimits(
          tx,
          targetDocId,
          [{ productId: cargoItem.inventoryId, quantity: targetQuantity }],
          gateOperation.id,
          cargoItem.id,
        );
      }

      // 4. Update the cargo item
      const updated = await tx.gateOperationProduct.update({
        where: { id: cargoItem.id },
        data: {
          quantId: quantId !== undefined ? quantId : cargoItem.quantId,
          locationId:
            locationId !== undefined ? locationId : cargoItem.locationId,
          quantity: targetQuantity,
          documentReferenceId: targetDocId,
        },
        include: {
          inventory: true,
          quant: true,
          location: true,
          gateOperation: true,
          documentReference: true,
        },
      });

      // 5. Reserve new stock
      if (quantId && quantId !== null) {
        await this.reserveQuantStock(
          tx,
          gateOperation.cardType,
          quantId,
          targetQuantity,
        );
      }

      // 6. Recalculate status and totals
      await this.updateGateStatusAndRealisasi(tx, gateOperation.id);

      return this.stripIdField(updated);
    });
  }

  /**
   * Attach a document reference to an existing Gate Operation and allocate
   * the unallocated cargo quantity to it.
   */
  async attachDocumentReference(uuid: string, documentReferenceId: number) {
    const gateOperation = await this.prisma.gateOperation.findUnique({
      where: { uuid },
    });

    if (!gateOperation) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }

    if (
      gateOperation.status === 'VERIFIED' ||
      gateOperation.status === 'CANCELED'
    ) {
      throw new BadRequestException(
        'Operasi gerbang sudah final dan tidak dapat diubah.',
      );
    }

    const doc = await this.prisma.documentReference.findUnique({
      where: { id: documentReferenceId },
    });
    if (!doc || doc.warehouseId !== gateOperation.warehouseId) {
      throw new NotFoundException('Dokumen referensi tidak ditemukan.');
    }

    await this.prisma.$transaction(async (tx) => {
      // Serialize allocation per gate operation to prevent duplicate links/allocations
      await tx.$queryRawUnsafe(
        'SELECT id FROM "GateOperation" WHERE id = $1 FOR UPDATE',
        gateOperation.id,
      );

      const existingLink = await tx.gateOperationDocumentReference.findFirst({
        where: { gateOperationId: gateOperation.id, documentReferenceId },
      });
      const current = await tx.gateOperation.findUnique({
        where: { id: gateOperation.id },
        select: { documentReferenceId: true },
      });

      if (existingLink || current?.documentReferenceId === documentReferenceId) {
        throw new BadRequestException(
          'Dokumen referensi sudah terhubung dengan operasi gerbang ini.',
        );
      }

      await tx.gateOperationDocumentReference.create({
        data: {
          gateOperationId: gateOperation.id,
          documentReferenceId,
        },
      });

      if (!current?.documentReferenceId) {
        await tx.gateOperation.update({
          where: { id: gateOperation.id },
          data: { documentReferenceId },
        });
      }

      await this.allocateDocumentReference(
        tx,
        gateOperation.id,
        documentReferenceId,
      );
    });

    return this.getGateOperationByUuid(uuid);
  }

  /**
   * Remove an attached document reference from a Gate Operation. Quantity
   * allocated to it returns to the unallocated cargo lines.
   */
  async removeDocumentReference(uuid: string, documentReferenceId: number) {
    const gateOperation = await this.prisma.gateOperation.findUnique({
      where: { uuid },
    });

    if (!gateOperation) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }

    if (
      gateOperation.status === 'VERIFIED' ||
      gateOperation.status === 'CANCELED'
    ) {
      throw new BadRequestException(
        'Operasi gerbang sudah final dan tidak dapat diubah.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(
        'SELECT id FROM "GateOperation" WHERE id = $1 FOR UPDATE',
        gateOperation.id,
      );

      await this.releaseDocumentReferenceAllocation(
        tx,
        gateOperation.id,
        documentReferenceId,
      );

      await tx.gateOperationDocumentReference.deleteMany({
        where: {
          gateOperationId: gateOperation.id,
          documentReferenceId,
        },
      });

      // If this was the primary documentReferenceId, reassign or set null
      if (gateOperation.documentReferenceId === documentReferenceId) {
        const remainingDoc =
          await tx.gateOperationDocumentReference.findFirst({
            where: { gateOperationId: gateOperation.id },
            orderBy: { createdAt: 'asc' },
          });
        await tx.gateOperation.update({
          where: { id: gateOperation.id },
          data: {
            documentReferenceId: remainingDoc
              ? remainingDoc.documentReferenceId
              : null,
          },
        });
      }
    });

    return this.getGateOperationByUuid(uuid);
  }

  /**
   * Allocate unallocated cargo lines (documentReferenceId = null) to a document.
   *
   * For every product+UoM on the gate operation that also appears on the document,
   * allocation = MIN(remaining document quantity, unallocated quantity). The
   * allocated part is split off the unallocated line(s) into a line linked to the
   * document, so the total quantity of the gate operation never changes and is
   * never counted twice.
   */
  private async allocateDocumentReference(
    tx: any,
    gateOperationId: number,
    documentReferenceId: number,
  ) {
    await tx.$queryRawUnsafe(
      'SELECT id FROM "DocumentReference" WHERE id = $1 FOR UPDATE',
      documentReferenceId,
    );

    const [lines, docItems] = await Promise.all([
      tx.gateOperationProduct.findMany({
        where: { gateOperationId },
        include: { inventory: true },
        orderBy: { id: 'asc' },
      }),
      tx.documentReferenceItem.findMany({ where: { documentReferenceId } }),
    ]);

    const productIds: number[] = Array.from(
      new Set(
        lines
          .filter((l: any) => l.documentReferenceId === null)
          .map((l: any) => l.inventoryId),
      ),
    );

    for (const inventoryId of productIds) {
      // Prevent duplicate allocation of the same document to the same product
      const alreadyAllocated = lines.some(
        (l: any) =>
          l.inventoryId === inventoryId &&
          l.documentReferenceId === documentReferenceId,
      );
      if (alreadyAllocated) continue;

      const unallocatedLines = lines.filter(
        (l: any) =>
          l.inventoryId === inventoryId &&
          l.documentReferenceId === null &&
          l.quantity > QTY_EPSILON,
      );
      if (unallocatedLines.length === 0) continue;

      const uom = unallocatedLines[0].inventory?.uom;
      const matchingDocItems = docItems.filter(
        (it: any) => it.inventoryId === inventoryId && isSameUom(it.uom, uom),
      );
      if (matchingDocItems.length === 0) continue;

      const docQty = matchingDocItems.reduce(
        (sum: number, it: any) => sum + (it.productQty || it.quantity || 0),
        0,
      );
      const realized = await tx.gateOperationProduct.aggregate({
        where: {
          inventoryId,
          documentReferenceId,
          gateOperation: { status: { notIn: ['CANCELED', 'REJECTED'] } },
        },
        _sum: { quantity: true },
      });
      const docRemaining = docQty - (realized._sum.quantity || 0);
      const unallocatedQty = unallocatedLines.reduce(
        (sum: number, l: any) => sum + l.quantity,
        0,
      );

      let toAllocate = roundQty(Math.min(docRemaining, unallocatedQty));
      if (toAllocate <= QTY_EPSILON) continue;

      for (const line of unallocatedLines) {
        if (toAllocate <= QTY_EPSILON) break;
        const take = roundQty(Math.min(line.quantity, toAllocate));

        if (line.quantity - take <= QTY_EPSILON) {
          // Whole line is allocated: link it instead of splitting
          await tx.gateOperationProduct.update({
            where: { id: line.id },
            data: { documentReferenceId },
          });
        } else {
          await tx.gateOperationProduct.update({
            where: { id: line.id },
            data: { quantity: roundQty(line.quantity - take) },
          });
          await tx.gateOperationProduct.create({
            data: {
              gateOperationId,
              inventoryId,
              quantity: take,
              notes: line.notes,
              quantId: line.quantId,
              locationId: line.locationId,
              documentReferenceId,
            },
          });
        }
        toAllocate = roundQty(toAllocate - take);
      }
    }
  }

  /**
   * Return quantity allocated to a document back to unallocated cargo lines,
   * merging into an existing unallocated line with the same stack/location.
   */
  private async releaseDocumentReferenceAllocation(
    tx: any,
    gateOperationId: number,
    documentReferenceId: number,
  ) {
    const allocatedLines = await tx.gateOperationProduct.findMany({
      where: { gateOperationId, documentReferenceId },
      orderBy: { id: 'asc' },
    });

    for (const line of allocatedLines) {
      const target = await tx.gateOperationProduct.findFirst({
        where: {
          gateOperationId,
          inventoryId: line.inventoryId,
          quantId: line.quantId,
          locationId: line.locationId,
          documentReferenceId: null,
          id: { not: line.id },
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
    }
  }

  /**
   * Per-product totals: quantity (all lines), allocated (lines linked to a
   * document) and remaining (unallocated lines). total = allocated + remaining.
   */
  private buildAllocationSummary(products: any[]) {
    const byProduct = new Map<number, any>();

    for (const p of products || []) {
      let row = byProduct.get(p.inventoryId);
      if (!row) {
        row = {
          productId: p.inventoryId,
          productName: p.inventory?.name || '',
          sku: p.inventory?.sku || '',
          uom: p.inventory?.uom || null,
          totalQty: 0,
          allocatedQty: 0,
          remainingQty: 0,
          allocations: [] as {
            documentReferenceId: number;
            documentNumber: string;
            quantity: number;
          }[],
        };
        byProduct.set(p.inventoryId, row);
      }

      row.totalQty += p.quantity;
      if (p.documentReferenceId) {
        row.allocatedQty += p.quantity;
        const existing = row.allocations.find(
          (a: any) => a.documentReferenceId === p.documentReferenceId,
        );
        if (existing) {
          existing.quantity += p.quantity;
        } else {
          row.allocations.push({
            documentReferenceId: p.documentReferenceId,
            documentNumber: p.documentReference?.documentNumber || '',
            quantity: p.quantity,
          });
        }
      } else {
        row.remainingQty += p.quantity;
      }
    }

    const items = Array.from(byProduct.values()).map((row) => ({
      ...row,
      totalQty: roundQty(row.totalQty),
      allocatedQty: roundQty(row.allocatedQty),
      remainingQty: roundQty(row.remainingQty),
      allocations: row.allocations.map((a: any) => ({
        ...a,
        quantity: roundQty(a.quantity),
      })),
    }));

    return {
      items,
      totalQty: roundQty(items.reduce((s, r) => s + r.totalQty, 0)),
      allocatedQty: roundQty(items.reduce((s, r) => s + r.allocatedQty, 0)),
      remainingQty: roundQty(items.reduce((s, r) => s + r.remainingQty, 0)),
    };
  }

  private async validateStackQuantity(
    tx: any,
    cardType: CardType,
    productId: number,
    quantity: number,
    quantId?: number | null,
    locationId?: number | null,
    gateOperationId?: number,
  ) {
    if (quantId && quantId !== null) {
      const quant = await tx.quant.findUnique({
        where: { id: quantId },
        include: { location: true },
      });
      if (!quant) {
        throw new BadRequestException('Tumpukan/stack tidak ditemukan.');
      }
      if (quant.inventoryId !== productId) {
        throw new BadRequestException(
          'Produk tidak cocok dengan tumpukan yang dipilih.',
        );
      }
      if (cardType === 'IN') {
        if (quantity > quant.quantity) {
          throw new BadRequestException(
            `Kuantitas muatan (${quantity}) tidak boleh melebihi kapasitas tumpukan ERP (${quant.quantity}).`,
          );
        }
      }
      if (cardType === 'OUT') {
        const warehouseId = quant.location.warehouseId;
        const reconciledStockMap = await getReconciledStockForQuants(
          tx,
          warehouseId,
          productId,
          gateOperationId,
        );
        const totalAvailable = reconciledStockMap.get(quantId) || 0;

        if (quantity > totalAvailable) {
          throw new BadRequestException(
            `Kuantitas (${quantity}) melebihi kuantitas tersedia di tumpukan (tersedia: ${totalAvailable}).`,
          );
        }
      }
      if (locationId && quant.locationId !== locationId) {
        throw new BadRequestException(
          'Lokasi tidak cocok dengan tumpukan yang dipilih.',
        );
      }
    }
  }

  private async reserveQuantStock(
    tx: any,
    cardType: CardType,
    quantId: number,
    qty: number,
  ) {
    // Quant table is read-only for transaction processes.
  }

  private async releaseQuantStock(
    tx: any,
    cardType: CardType,
    quantId: number,
    qty: number,
  ) {
    // Quant table is read-only for transaction processes.
  }

  private async processStockReductionOnCompletion(
    tx: any,
    gateOperationId: number,
  ) {
    // Quant table is read-only for transaction processes.
  }

  async generateDeliveryOrderPdf(
    idOrUuid: string,
    userId?: number,
  ): Promise<Buffer> {
    const gateOperation = await this.prisma.gateOperation.findFirst({
      where: {
        OR: [
          { uuid: idOrUuid },
          { id: isNaN(Number(idOrUuid)) ? -1 : parseInt(idOrUuid, 10) },
        ],
      },
      include: {
        documentReference: {
          include: { items: true },
        },
        documentReferences: {
          include: {
            documentReference: {
              include: { items: true },
            },
          },
        },
        products: {
          include: {
            inventory: true,
            location: true,
            quant: true,
          },
        },
        verifiedBy: {
          include: {
            signatures: {
              where: { isActive: true },
            },
          },
        },
      },
    });

    if (!gateOperation) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }

    const appDomain = this.configService.get<string>('FRONTEND_URL');
    const verificationUrl = buildFrontendUrl(
      appDomain,
      `/gate-operations/${gateOperation.uuid}`,
    );

    const qrCodeBuffer = await QRCode.toBuffer(verificationUrl, {
      type: 'png',
      width: 150,
      margin: 1,
    });

    let signatureBuffer: Buffer | null = null;
    let verifierName = '........................';
    let activeSig: any = null;

    if (userId) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        include: {
          signatures: {
            where: { isActive: true },
          },
        },
      });
      if (user) {
        verifierName = user.name;
        activeSig = user.signatures?.[0];
      }
    } else if (gateOperation.verifiedBy) {
      verifierName = gateOperation.verifiedBy.name;
      activeSig = gateOperation.verifiedBy.signatures?.[0];
    }

    if (activeSig?.fileKey) {
      try {
        signatureBuffer = await this.storageService.getFileBuffer(
          activeSig.fileKey,
        );
      } catch (err: any) {
        this.logger.warn(
          `Failed to fetch user signature image from storage: ${err.message}`,
        );
      }
    }

    const logoBuffer = await this.getLogoBuffer();

    // Aggregate all document references and partners
    const rawDocRefs = gateOperation.documentReferences?.length
      ? gateOperation.documentReferences
          .map((r: any) => r.documentReference)
          .filter(Boolean)
      : (gateOperation.documentReference ? [gateOperation.documentReference] : []);

    const partners = Array.from(
      new Set(
        rawDocRefs
          .map((doc: any) => doc.partnerName || gateOperation.clientPartner)
          .filter((name: any): name is string => Boolean(name && name.trim())),
      ),
    );

    if (partners.length === 0 && gateOperation.clientPartner) {
      partners.push(gateOperation.clientPartner);
    }

    const docList = rawDocRefs.length > 0
      ? Array.from(
          new Set(
            rawDocRefs
              .map((d: any) => d.origin || d.documentNumber)
              .filter((n: any): n is string => Boolean(n && n.trim())),
          ),
        )
      : (gateOperation.documentReference?.origin || gateOperation.documentReference?.documentNumber
          ? [gateOperation.documentReference?.origin || gateOperation.documentReference?.documentNumber]
          : []);

    // 3 Copies configuration: Driver, Petugas, Pos Satpam
    const copies = [
      {
        key: 'DRIVER',
        titleLabel: 'Lembar Untuk: Driver',
        hasBadge: true,
        badgeText: '[ LEMBAR DRIVER ]',
        badgeBorder: '#1e3a8a',
        badgeBg: '#eff6ff',
        badgeTextColor: '#1e3a8a',
        needSignature: false,
      },
      {
        key: 'PETUGAS',
        titleLabel: 'Lembar Untuk: Petugas',
        hasBadge: false, // Petugas tetap barcode di pojok kanan atas tanpa tanda/label
        needSignature: true,
      },
      {
        key: 'POS_SATPAM',
        titleLabel: 'Lembar Untuk: Pos Satpam',
        hasBadge: true,
        badgeText: '[ POS SATPAM ]',
        badgeBorder: '#b91c1c',
        badgeBg: '#fef2f2',
        badgeTextColor: '#b91c1c',
        needSignature: false,
      },
    ];

    const rawProducts = gateOperation.products || [];
    const prodMap = new Map<string, any>();
    rawProducts.forEach((p: any) => {
      const key = `${p.inventoryId || 0}_${p.locationId || 0}`;
      if (prodMap.has(key)) {
        const existing = prodMap.get(key);
        existing.quantity += p.quantity;
        if (p.notes && p.notes.trim()) {
          existing.notes = existing.notes
            ? `${existing.notes}, ${p.notes}`
            : p.notes;
        }
      } else {
        prodMap.set(key, {
          ...p,
          inventory: p.inventory ? { ...p.inventory } : null,
          location: p.location ? { ...p.location } : null,
          quant: p.quant ? { ...p.quant } : null,
        });
      }
    });
    const products = Array.from(prodMap.values());

    const secondaryQtyMap = new Map<string, number>();
    products.forEach((p: any) => {
      const secQty = this.getSecondaryQty(p.quantity, p.inventory?.uom);
      const secUnit = this.getSecondaryUnit(p.inventory?.uom);
      const current = secondaryQtyMap.get(secUnit) || 0;
      secondaryQtyMap.set(secUnit, current + secQty);
    });
    const secQtyEntries = Array.from(secondaryQtyMap.entries());

    const dateStr = new Date(gateOperation.createdAt).toLocaleDateString(
      'id-ID',
      {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      },
    );

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 40, size: 'A4' });
      const buffers: Buffer[] = [];

      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', (err) => reject(err));

      copies.forEach((copy, copyIdx) => {
        if (copyIdx > 0) {
          doc.addPage({ margin: 40, size: 'A4' });
        }

        // Draw Top Header
        // Logo (Left)
        if (logoBuffer) {
          doc.image(logoBuffer, 40, 35, { fit: [70, 40] });
        } else {
          doc.rect(40, 35, 50, 40).fill('#1e3a8a');
          doc
            .fillColor('#ffffff')
            .fontSize(11)
            .font('Helvetica-Bold')
            .text('BULOG', 45, 43);
          doc.fontSize(8).text('WMS', 54, 57);
        }

        // Header Text (Center)
        doc
          .fillColor('#1e293b')
          .fontSize(13)
          .font('Helvetica-Bold')
          .text('SURAT PENGANTAR / SURAT JALAN', 115, 38, {
            align: 'center',
            width: 280,
          });

        doc
          .fillColor(
            copy.hasBadge && copy.badgeTextColor
              ? copy.badgeTextColor
              : '#64748b',
          )
          .fontSize(8.5)
          .font('Helvetica-Bold')
          .text(copy.titleLabel, 115, 55, {
            align: 'center',
            width: 280,
          });

        // Top Right Corner element
        if (
          copy.hasBadge &&
          copy.badgeText &&
          copy.badgeBg &&
          copy.badgeBorder &&
          copy.badgeTextColor
        ) {
          // Driver & Pos Satpam: clear prominent badge at top-right corner
          doc.save();
          doc
            .roundedRect(405, 30, 150, 24, 4)
            .lineWidth(1.5)
            .fillAndStroke(copy.badgeBg, copy.badgeBorder);
          doc
            .fillColor(copy.badgeTextColor)
            .fontSize(10)
            .font('Helvetica-Bold')
            .text(copy.badgeText, 405, 37, { width: 150, align: 'center' });
          doc.restore();

          // Barcode / QR beside or below
          doc.image(qrCodeBuffer, 515, 58, { width: 38, height: 38 });
        } else {
          // Petugas: barcode di pojok kanan atas tanpa tanda / label
          doc.image(qrCodeBuffer, 505, 35, { width: 50, height: 50 });
        }

        doc.moveTo(40, 100).lineTo(555, 100).lineWidth(1.5).stroke('#1e3a8a');

        // General Info Section
        doc.fillColor('#334155').fontSize(9).font('Helvetica');
        let currentY = 112;

        const formatValueText = (val: string | string[]) => {
          if (!val) return '-';
          if (Array.isArray(val)) {
            if (val.length === 0) return '-';
            return val.map((item) => `•  ${item}`).join('\n');
          }
          return val;
        };

        const drawInfoRow = (
          label1: string,
          val1: string | string[],
          label2: string,
          val2: string | string[],
        ) => {
          doc.font('Helvetica-Bold');
          const hLabel1 = label1 ? doc.heightOfString(label1, { width: 120 }) : 0;
          const hLabel2 = label2 ? doc.heightOfString(label2, { width: 110 }) : 0;

          const valText1 = formatValueText(val1);
          const valText2 = formatValueText(val2);

          doc.font('Helvetica');
          const hVal1 = label1
            ? doc.heightOfString(valText1, { width: 132 })
            : 0;
          const hVal2 = label2
            ? doc.heightOfString(valText2, { width: 117 })
            : 0;

          const rowHeight = Math.max(hLabel1, hLabel2, hVal1, hVal2, 14);

          if (label1) {
            doc
              .font('Helvetica-Bold')
              .fillColor('#64748b')
              .text(label1, 40, currentY, { width: 120 });
            doc
              .font('Helvetica')
              .fillColor('#1e293b')
              .text(':', 160, currentY, { width: 8 });
            doc
              .font('Helvetica')
              .fillColor('#1e293b')
              .text(valText1, 168, currentY, { width: 132 });
          }

          if (label2) {
            doc
              .font('Helvetica-Bold')
              .fillColor('#64748b')
              .text(label2, 320, currentY, { width: 110 });
            doc
              .font('Helvetica')
              .fillColor('#1e293b')
              .text(':', 430, currentY, { width: 8 });
            doc
              .font('Helvetica')
              .fillColor('#1e293b')
              .text(valText2, 438, currentY, { width: 117 });
          }

          currentY += rowHeight + 4;
        };

        drawInfoRow(
          'No Tiket',
          gateOperation.opNumber,
          'Tujuan / Partner',
          partners,
        );
        drawInfoRow('Tanggal', dateStr, 'Nama Driver', gateOperation.driverName);
        drawInfoRow(
          'No. Dokumen Ref',
          docList,
          'Nomor Plat',
          gateOperation.licensePlate,
        );
        drawInfoRow('No. Telp Driver', gateOperation.driverPhone || '-', '', '');

        doc
          .moveTo(40, currentY + 5)
          .lineTo(555, currentY + 5)
          .lineWidth(0.5)
          .stroke('#cbd5e1');
        currentY += 15;

        // Table Header
        doc.fillColor('#f8fafc').rect(40, currentY, 515, 20).fill();
        doc.fillColor('#475569').fontSize(8).font('Helvetica-Bold');
        doc.text('No', 45, currentY + 6, { width: 20 });
        doc.text('Nama Produk', 70, currentY + 6, { width: 180 });
        doc.text('SKU', 255, currentY + 6, { width: 50 });
        doc.text('UOM', 310, currentY + 6, { width: 30 });
        doc.text('Jumlah', 345, currentY + 6, { width: 45, align: 'right' });
        doc.text('Kuantum', 395, currentY + 6, { width: 60, align: 'right' });
        doc.text('Location', 460, currentY + 6, { width: 95 });

        currentY += 20;

        // Table Rows
        let totalQty = 0;
        products.forEach((p: any, idx: number) => {
          if (currentY + 25 > 720) {
            doc.addPage();
            currentY = 50;
          }

          const locationName = p.location?.displayName || '-';
          doc.fillColor('#1e293b').fontSize(8).font('Helvetica');
          doc.text(String(idx + 1), 45, currentY + 4, { width: 20 });
          doc.text(p.inventory?.name || '-', 70, currentY + 4, { width: 180 });
          doc.text(p.inventory?.sku || '-', 255, currentY + 4, { width: 50 });
          doc.text(p.inventory?.uom || '-', 310, currentY + 4, { width: 30 });
          doc.text(p.quantity.toLocaleString('id-ID'), 345, currentY + 4, {
            width: 45,
            align: 'right',
          });
          doc.text(
            this.formatSecondaryQty(p.quantity, p.inventory?.uom),
            395,
            currentY + 4,
            { width: 60, align: 'right' },
          );
          doc.text(locationName, 460, currentY + 4, { width: 95 });

          totalQty += p.quantity;

          doc
            .moveTo(40, currentY + 18)
            .lineTo(555, currentY + 18)
            .lineWidth(0.5)
            .stroke('#e2e8f0');
          currentY += 18;
        });

        // Summary Card
        currentY += 10;
        if (currentY + 120 > 750) {
          doc.addPage();
          currentY = 50;
        }

        const numSecQtyLines =
          secQtyEntries.length > 0 ? secQtyEntries.length : 1;
        const rectHeight = 40 + numSecQtyLines * 14;

        doc.fillColor('#f8fafc').rect(320, currentY, 235, rectHeight).fill();
        doc.fillColor('#475569').fontSize(8.5).font('Helvetica-Bold');
        doc.text('Total Jenis Barang', 330, currentY + 8);
        doc.text(`:  ${products.length}`, 430, currentY + 8);

        doc.text('Total Quantity', 330, currentY + 22);
        doc.text(`:  ${totalQty.toLocaleString('id-ID')}`, 430, currentY + 22);

        if (secQtyEntries.length === 0) {
          doc.text('Total Kuantum', 330, currentY + 36);
          doc.text(`:  0 Kg`, 430, currentY + 36);
        } else {
          secQtyEntries.forEach(([unit, sumSecQty], index) => {
            const lineY = currentY + 36 + index * 14;
            doc.text(index === 0 ? 'Total Kuantum' : '', 330, lineY);
            doc.text(
              `:  ${sumSecQty.toLocaleString('id-ID')} ${unit}`,
              430,
              lineY,
            );
          });
        }

        // Warning Note Section
        currentY += rectHeight + 15;
        if (currentY + 20 > 750) {
          doc.addPage();
          currentY = 50;
        }
        doc
          .fillColor('#ef4444')
          .fontSize(8)
          .font('Helvetica-Oblique')
          .text(
            'Catatan: Barang atau muatan setelah meninggalkan Gudang menjadi tanggung jawab Driver / Penerima.',
            40,
            currentY,
            { width: 515, align: 'center' },
          );

        currentY += 25;

        // Signatures
        if (currentY + 80 > 750) {
          doc.addPage();
          currentY = 50;
        }
        doc.fillColor('#1e293b').fontSize(9).font('Helvetica');
        doc.text('Pengangkut / Driver', 70, currentY, {
          width: 150,
          align: 'center',
        });
        doc.text('Mengetahui', 375, currentY, { width: 150, align: 'center' });

        if (signatureBuffer && activeSig?.fileKey) {
          const fileKeyLower = activeSig.fileKey.toLowerCase();
          if (
            fileKeyLower.endsWith('.png') ||
            fileKeyLower.endsWith('.jpg') ||
            fileKeyLower.endsWith('.jpeg')
          ) {
            const imageX = 375 + (150 - 100) / 2;
            try {
              doc.image(signatureBuffer, imageX, currentY + 15, {
                fit: [100, 45],
              });
            } catch (err: any) {
              this.logger.warn(
                `Failed to render signature image in PDF: ${err.message}`,
              );
            }
          }
        }

        currentY += 65;
        doc
          .font('Helvetica-Bold')
          .text(`(  ${gateOperation.driverName}  )`, 70, currentY, {
            width: 150,
            align: 'center',
          });

        doc.font('Helvetica-Bold').text(`(  ${verifierName}  )`, 375, currentY, {
          width: 150,
          align: 'center',
        });
      });

      doc.end();
    });
  }

  async generateDeliveryOrderHtml(
    idOrUuid: string,
    userId?: number,
  ): Promise<string> {
    const gateOperation = await this.prisma.gateOperation.findFirst({
      where: {
        OR: [
          { uuid: idOrUuid },
          { id: isNaN(Number(idOrUuid)) ? -1 : parseInt(idOrUuid, 10) },
        ],
      },
      include: {
        documentReference: {
          include: { items: true },
        },
        documentReferences: {
          include: {
            documentReference: {
              include: { items: true },
            },
          },
        },
        products: {
          include: {
            inventory: true,
            location: true,
            quant: true,
          },
        },
        verifiedBy: {
          include: {
            signatures: {
              where: { isActive: true },
            },
          },
        },
      },
    });

    if (!gateOperation) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }

    const appDomain =
      this.configService.get<string>('APP_DOMAIN') || 'localhost:3001';
    const useSSL =
      this.configService.get<string>('FRONTEND_USE_SSL') === 'true';
    const protocol = useSSL ? 'https' : 'http';
    const verificationUrl = `${protocol}://${appDomain}/gate-operations/${gateOperation.uuid}`;

    const qrCodeDataUrl = await QRCode.toDataURL(verificationUrl);
    const logoBuffer = await this.getLogoBuffer();
    const logoUrl = logoBuffer
      ? `data:image/png;base64,${logoBuffer.toString('base64')}`
      : null;

    let signatureUrl: string | null = null;
    let verifierName = '........................';
    let activeSig: any = null;

    if (gateOperation.verifiedBy) {
      verifierName = gateOperation.verifiedBy.name;
      activeSig = gateOperation.verifiedBy.signatures?.[0];
    } else if (userId) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        include: {
          signatures: {
            where: { isActive: true },
          },
        },
      });
      if (user) {
        verifierName = user.name;
        activeSig = user.signatures?.[0];
      }
    }

    if (activeSig?.fileKey) {
      try {
        const sigBuffer = await this.storageService.getFileBuffer(
          activeSig.fileKey,
        );
        let mimeType = 'image/png';
        if (
          activeSig.fileKey.toLowerCase().endsWith('.jpg') ||
          activeSig.fileKey.toLowerCase().endsWith('.jpeg')
        ) {
          mimeType = 'image/jpeg';
        } else if (activeSig.fileKey.toLowerCase().endsWith('.svg')) {
          mimeType = 'image/svg+xml';
        }
        signatureUrl = `data:${mimeType};base64,${sigBuffer.toString('base64')}`;
      } catch (err: any) {
        this.logger.warn(
          `Failed to fetch user signature image for HTML: ${err.message}`,
        );
      }
    }

    const dateStr = new Date(gateOperation.createdAt).toLocaleDateString(
      'id-ID',
      {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      },
    );

    const rawDocRefs = gateOperation.documentReferences?.length
      ? gateOperation.documentReferences
          .map((r: any) => r.documentReference)
          .filter(Boolean)
      : (gateOperation.documentReference ? [gateOperation.documentReference] : []);

    const partners = Array.from(
      new Set(
        rawDocRefs
          .map((doc: any) => doc.partnerName || gateOperation.clientPartner)
          .filter((name: any): name is string => Boolean(name && name.trim())),
      ),
    );

    if (partners.length === 0 && gateOperation.clientPartner) {
      partners.push(gateOperation.clientPartner);
    }

    const docList = rawDocRefs.length > 0
      ? Array.from(
          new Set(
            rawDocRefs
              .map((d: any) => d.origin || d.documentNumber)
              .filter((n: any): n is string => Boolean(n && n.trim())),
          ),
        )
      : (gateOperation.documentReference?.origin || gateOperation.documentReference?.documentNumber
          ? [gateOperation.documentReference?.origin || gateOperation.documentReference?.documentNumber]
          : []);

    const docNumberListHtml =
      docList.length === 0
        ? ': -'
        : `
          <div style="display: flex; gap: 4px; align-items: flex-start;">
            <span style="line-height: 1.5;">:</span>
            <ul style="margin: 0; padding-left: 16px; list-style-type: disc;">
              ${docList.map((d) => `<li style="margin-bottom: 2px;">${d}</li>`).join('')}
            </ul>
          </div>
        `;

    const partnerListHtml =
      partners.length === 0
        ? ': -'
        : `
          <div style="display: flex; gap: 4px; align-items: flex-start;">
            <span style="line-height: 1.5;">:</span>
            <ul style="margin: 0; padding-left: 16px; list-style-type: disc;">
              ${partners.map((p) => `<li style="margin-bottom: 2px;">${p}</li>`).join('')}
            </ul>
          </div>
        `;

    const rawProducts = gateOperation.products || [];
    const prodMap = new Map<string, any>();
    rawProducts.forEach((p: any) => {
      const key = `${p.inventoryId || 0}_${p.locationId || 0}`;
      if (prodMap.has(key)) {
        const existing = prodMap.get(key);
        existing.quantity += p.quantity;
        if (p.notes && p.notes.trim()) {
          existing.notes = existing.notes
            ? `${existing.notes}, ${p.notes}`
            : p.notes;
        }
      } else {
        prodMap.set(key, {
          ...p,
          inventory: p.inventory ? { ...p.inventory } : null,
          location: p.location ? { ...p.location } : null,
          quant: p.quant ? { ...p.quant } : null,
        });
      }
    });
    const products = Array.from(prodMap.values());
    const totalQty = products.reduce((sum, p) => sum + p.quantity, 0);

    const secondaryQtyMap = new Map<string, number>();
    products.forEach((p) => {
      const secQty = this.getSecondaryQty(p.quantity, p.inventory?.uom);
      const secUnit = this.getSecondaryUnit(p.inventory?.uom);
      const current = secondaryQtyMap.get(secUnit) || 0;
      secondaryQtyMap.set(secUnit, current + secQty);
    });

    const secQtyEntries = Array.from(secondaryQtyMap.entries());
    const totalKuantumRowsHtml =
      secQtyEntries.length === 0
        ? `
        <div class="summary-row" style="margin-top: 5px; border-top: 1px solid #cbd5e1; padding-top: 5px;">
          <div class="summary-label">Total Kuantum</div>
          <div class="summary-value">0 Kg</div>
        </div>
      `
        : secQtyEntries
            .map(
              ([unit, sumSecQty], idx) => `
        <div class="summary-row" style="margin-top: 5px; ${idx === 0 ? 'border-top: 1px solid #cbd5e1; padding-top: 5px;' : ''}">
          <div class="summary-label">${idx === 0 ? 'Total Kuantum' : ''}</div>
          <div class="summary-value">${sumSecQty.toLocaleString('id-ID')} ${unit}</div>
        </div>
      `,
            )
            .join('');

    const rowsHtml = products
      .map((p, idx) => {
        const locationName = p.location?.displayName || '-';
        const secondaryQtyStr = this.formatSecondaryQty(
          p.quantity,
          p.inventory?.uom,
        );
        return `
        <tr>
          <td style="padding: 8px; border-bottom: 1px solid #e2e8f0; text-align: center;">${idx + 1}</td>
          <td style="padding: 8px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">${p.inventory?.name || '-'}</td>
          <td style="padding: 8px; border-bottom: 1px solid #e2e8f0; font-family: monospace;">${p.inventory?.sku || '-'}</td>
          <td style="padding: 8px; border-bottom: 1px solid #e2e8f0; text-align: center;">${p.inventory?.uom || '-'}</td>
          <td style="padding: 8px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: bold;">${p.quantity.toLocaleString('id-ID')}</td>
          <td style="padding: 8px; border-bottom: 1px solid #e2e8f0; text-align: right;">${secondaryQtyStr}</td>
          <td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${locationName}</td>
        </tr>
      `;
      })
      .join('');

    const copies = [
      {
        key: 'DRIVER',
        label: '',
        hasBadge: true,
        badgeText: '[ DRIVER ]',
        badgeBorder: '#1e3a8a',
        badgeBg: '#eff6ff',
        badgeTextColor: '#1e3a8a',
        needSignature: false,
      },
      {
        key: 'PETUGAS',
        label: '',
        hasBadge: false, // Petugas tetap barcode di pojok kanan atas tanpa tanda/label
        needSignature: true,
      },
      {
        key: 'POS_SATPAM',
        label: '',
        hasBadge: true,
        badgeText: '[ POS SATPAM ]',
        badgeBorder: '#b91c1c',
        badgeBg: '#fef2f2',
        badgeTextColor: '#b91c1c',
        needSignature: false,
      },
    ];

    const copyContainersHtml = copies
      .map((copy) => {
        const topHeaderRightHtml = copy.hasBadge
          ? `
            <div style="text-align: right; min-width: 140px;">
              <div style="display: inline-block; border: 2px solid ${copy.badgeBorder}; background: ${copy.badgeBg}; color: ${copy.badgeTextColor}; font-weight: 800; font-size: 12px; padding: 4px 12px; border-radius: 6px; text-align: center; letter-spacing: 0.5px;">
                ${copy.badgeText}
              </div>
            </div>
          `
          : `
            <div class="qr-box">
              <img src="${qrCodeDataUrl}" style="width: 55px; height: 55px; display: inline-block;" alt="Verification QR" />
            </div>
          `;

        return `
        <div class="copy-page container">
          <div class="header">
            <div class="logo-box-img">
              ${
                logoUrl
                  ? `<img src="${logoUrl}" style="height: 40px; max-width: 100%; object-fit: contain;" alt="Logo BULOG" />`
                  : `<div class="logo-box">BULOG<span class="logo-sub">WMS</span></div>`
              }
            </div>
            <div class="title">
              SURAT PENGANTAR / SURAT JALAN
              <div style="font-size: 11px; font-weight: bold; color: ${copy.hasBadge ? copy.badgeTextColor : '#64748b'}; margin-top: 3px;">
                ${copy.label}
              </div>
            </div>
            ${topHeaderRightHtml}
          </div>
          
          <div class="info-grid">
            <div class="info-col">
              <table>
                <tr>
                  <td class="info-label">No Tiket</td>
                  <td class="info-value">: ${gateOperation.opNumber}</td>
                </tr>
                <tr>
                  <td class="info-label">Tanggal</td>
                  <td class="info-value">: ${dateStr}</td>
                </tr>
                <tr>
                  <td class="info-label">Nomor Dokumen Referensi</td>
                  <td class="info-value">${docNumberListHtml}</td>
                </tr>
              </table>
            </div>
            <div class="info-col">
              <table>
                <tr>
                  <td class="info-label">Tujuan / Partner</td>
                  <td class="info-value">${partnerListHtml}</td>
                </tr>
                <tr>
                  <td class="info-label">Nama Driver</td>
                  <td class="info-value">: ${gateOperation.driverName}</td>
                </tr>
                <tr>
                  <td class="info-label">Nomor Plat</td>
                  <td class="info-value">: ${gateOperation.licensePlate}</td>
                </tr>
                <tr>
                  <td class="info-label">No. Telp Driver</td>
                  <td class="info-value">: ${gateOperation.driverPhone || '-'}</td>
                </tr>
              </table>
            </div>
          </div>

          <table class="cargo-table">
            <thead>
              <tr>
                <th style="width: 30px; text-align: center;">No</th>
                <th style="width: 250px;">Nama Produk</th>
                <th style="width: 80px;">SKU</th>
                <th style="width: 50px; text-align: center;">UOM</th>
                <th style="width: 90px; text-align: right;">Jumlah Muatan</th>
                <th style="width: 90px; text-align: right;">Kuantum</th>
                <th style="width: 120px;">Location</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>

          <div class="summary-card">
            <div class="summary-row">
              <div class="summary-label">Total Jenis Barang</div>
              <div class="summary-value">${products.length}</div>
            </div>
            <div class="summary-row" style="margin-top: 5px; border-top: 1px solid #cbd5e1; padding-top: 5px;">
              <div class="summary-label">Total Quantity</div>
              <div class="summary-value">${totalQty.toLocaleString('id-ID')}</div>
            </div>
            ${totalKuantumRowsHtml}
          </div>

          <div style="margin-top: 20px; margin-bottom: 20px; font-style: italic; color: #ef4444; font-size: 10px; text-align: center; border: 1px dashed #fca5a5; padding: 8px; border-radius: 4px; background-color: #fef2f2;">
            Catatan: Barang atau muatan setelah meninggalkan Gudang menjadi tanggung jawab Driver / Penerima.
          </div>

          <div class="signatures" style="display: ${copy.needSignature ? 'flex' : 'none'}">
            <div class="signature-box">
              <div>Pengangkut / Driver</div>
              <div class="signature-space"></div>
              <div class="signature-name">${gateOperation.driverName}</div>
            </div>
            <div class="signature-box">
              <div>Mengetahui</div>
              <div class="signature-space" style="display: flex; align-items: center; justify-content: center; height: 60px;">
                ${
                  signatureUrl
                    ? `<img src="${signatureUrl}" style="max-height: 55px; max-width: 150px; object-fit: contain;" alt="Signature" />`
                    : ''
                }
              </div>
              <div class="signature-name">${verifierName}</div>
            </div>
          </div>
        </div>
      `;
      })
      .join('<div class="no-print" style="margin: 30px auto; border-top: 2px dashed #cbd5e1; max-width: 800px;"></div>');

    return `
      <!DOCTYPE html>
      <html lang="id">
      <head>
        <meta charset="UTF-8">
        <title>Surat Jalan (3 Lembar) - ${gateOperation.opNumber}</title>
        <style>
          @page {
            size: A4 portrait;
            margin: 15mm;
          }
          body {
            font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
            color: #1e293b;
            margin: 0;
            padding: 0;
            font-size: 12px;
            line-height: 1.5;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .container {
            max-width: 800px;
            margin: 0 auto 30px auto;
            background: #fff;
          }
          .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 3px double #1e3a8a;
            padding-bottom: 15px;
            margin-bottom: 20px;
          }
          .logo-box-img {
            width: 120px;
            display: flex;
            align-items: center;
            justify-content: flex-start;
          }
          .logo-box {
            background-color: #1e3a8a;
            color: #ffffff;
            font-weight: bold;
            padding: 8px 12px;
            border-radius: 4px;
            font-size: 14px;
            text-align: center;
            line-height: 1.2;
            width: 80px;
          }
          .logo-sub {
            font-size: 10px;
            font-weight: normal;
            display: block;
            letter-spacing: 1px;
          }
          .title {
            font-size: 16px;
            font-weight: bold;
            color: #1e293b;
            text-align: center;
            flex-grow: 1;
          }
          .qr-box {
            text-align: right;
            width: 120px;
          }
          .info-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 15px;
            margin-bottom: 25px;
          }
          .info-col table {
            width: 100%;
            border-collapse: collapse;
          }
          .info-col td {
            padding: 4px 0;
            vertical-align: top;
          }
          .info-label {
            font-weight: bold;
            color: #64748b;
            width: 130px;
          }
          .info-value {
            color: #1e293b;
            word-break: break-word;
          }
          .cargo-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 20px;
          }
          .cargo-table th {
            background-color: #f8fafc;
            color: #475569;
            font-weight: bold;
            text-align: left;
            padding: 8px;
            border-bottom: 2px solid #cbd5e1;
            font-size: 11px;
            text-transform: uppercase;
          }
          .summary-card {
            background-color: #f8fafc;
            border: 1px solid #e2e8f0;
            padding: 12px 20px;
            width: 250px;
            margin-left: auto;
            margin-bottom: 40px;
            border-radius: 6px;
          }
          .summary-row {
            display: flex;
            justify-content: space-between;
            padding: 4px 0;
          }
          .summary-label {
            font-weight: bold;
            color: #475569;
          }
          .summary-value {
            font-weight: bold;
            color: #1e293b;
          }
          .signatures {
            display: flex;
            justify-content: space-between;
            margin-top: 50px;
            padding: 0 40px;
          }
          .signature-box {
            text-align: center;
            width: 180px;
          }
          .signature-space {
            height: 60px;
          }
          .signature-name {
            font-weight: bold;
            border-bottom: 1px solid #1e293b;
            padding-bottom: 2px;
          }
          @media print {
            body {
              font-size: 11px;
            }
            .no-print {
              display: none !important;
            }
            .container {
              width: 100%;
              margin: 0;
            }
            .copy-page {
              page-break-after: always;
              break-after: page;
            }
            .copy-page:last-child {
              page-break-after: auto;
              break-after: auto;
            }
          }
        </style>
      </head>
      <body>
        <div class="no-print" style="background: #1e293b; color: white; padding: 12px 24px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
          <div>
            <strong style="font-size: 14px;">Print Preview Surat Jalan (3 Lembar Otomatis)</strong>
            <div style="font-size: 11px; color: #94a3b8; margin-top: 2px;">Dokumen ini akan mencetak 3 copy otomatis: LEMBAR DRIVER, PETUGAS (Barcode pojok kanan), dan POS SATPAM.</div>
          </div>
          <button onclick="window.print()" style="background: #2563eb; color: white; border: none; padding: 9px 20px; font-weight: bold; border-radius: 6px; cursor: pointer; font-size: 13px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">
            🖨️ Print 3 Copy Sekarang
          </button>
        </div>
        ${copyContainersHtml}
      </body>
      </html>
    `;
  }
  private getSecondaryQty(qty: number, uom?: string | null): number {
    if (!uom) return qty;
    // Match the first sequence of digits potentially including a decimal point
    const match = uom.match(/(\d+(?:\.\d+)?)/);
    const multiplier = match ? parseFloat(match[0]) : 1;
    return qty * multiplier;
  }

  private getSecondaryUnit(uom?: string | null): string {
    if (!uom) return 'Kg';
    const uomLower = uom.toLowerCase();
    if (uomLower.includes('liter') || uomLower.includes('litre')) {
      return 'Liter';
    }
    if (/\d+(?:\.\d+)?\s*(l|L)(?![a-zA-Z])/.test(uom)) {
      return 'L';
    }
    return 'Kg';
  }

  private formatSecondaryQty(qty: number, uom?: string | null): string {
    const secondaryQty = this.getSecondaryQty(qty, uom);
    const unit = this.getSecondaryUnit(uom);
    return `${secondaryQty.toLocaleString('id-ID', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 3,
    })} ${unit}`;
  }

  private sanitizeVerification(verification: any) {
    if (!verification) return null;
    const mapped = { ...verification };
    if (mapped.attachments && Array.isArray(mapped.attachments)) {
      mapped.attachments = mapped.attachments.map((attach: any) => ({
        ...attach,
        url: this.storageService.getFilePublicUrl(attach.filePath),
      }));
    }
    return this.stripIdField(mapped);
  }

  async getVerificationHistory(operationUuid: string) {
    const gateOperation = await this.prisma.gateOperation.findUnique({
      where: { uuid: operationUuid },
    });

    if (!gateOperation) {
      throw new NotFoundException('Gate operation tidak ditemukan.');
    }

    const logs = await this.prisma.auditLog.findMany({
      where: {
        action: {
          in: [
            'GATE_OPERATION_CREATE',
            'GATE_OPERATION_VERIFY',
            'GATE_OPERATION_CANCEL',
            'GATE_OPERATION_CONFIRM',
            'GATE_OPERATION_REJECT',
            'GATE_OPERATION_ASSIGN_REFERENCES',
            'GATE_OPERATION_UNASSIGN_REFERENCE',
            'GATE_OPERATION_CARGO_ADD',
            'GATE_OPERATION_CARGO_UPDATE',
            'GATE_OPERATION_CARGO_DELETE',
            'GATE_OPERATION_UPDATE',
            'GATE_OPERATION_NOTES_ATTACHMENTS_UPDATE',
          ],
        },
        details: {
          contains: operationUuid,
        },
      },
      include: {
        actor: {
          select: { name: true, email: true },
        },
      },
      orderBy: { timestamp: 'desc' },
    });

    return logs.map((log) => {
      let parsedDetails = null;
      try {
        parsedDetails = log.details ? JSON.parse(log.details) : null;
      } catch (err) {
        // ignore
      }
      return {
        uuid: log.uuid,
        action: log.action,
        timestamp: log.timestamp,
        actor: log.actor,
        details: parsedDetails,
      };
    });
  }

  async bulkApprove(uuids: string[], userId: number) {
    let successCount = 0;
    let failedCount = 0;
    const results: Array<{ id: string; success: boolean; message?: string }> =
      [];

    for (const uuid of uuids) {
      try {
        const gateOperation = await this.prisma.gateOperation.findUnique({
          where: { uuid },
          include: {
            documentReferences: true,
          },
        });

        if (!gateOperation) {
          throw new NotFoundException('Gate operation tidak ditemukan.');
        }

        if (gateOperation.status !== 'PENDING') {
          throw new BadRequestException(
            'Operasi gerbang tidak dalam status PENDING.',
          );
        }

        const hasDocRefs =
          gateOperation.documentReferenceId ||
          (gateOperation.documentReferences &&
            gateOperation.documentReferences.length > 0);

        if (!hasDocRefs) {
          throw new BadRequestException('Dokumen referensi tidak ditemukan.');
        }

        // Call the single confirm verification business logic
        await this.confirmGateVerification(uuid, userId);

        // Record individual audit log
        await this.auditLogService.log({
          actorId: userId,
          action: 'GATE_OPERATION_CONFIRM',
          details: {
            operationUuid: uuid,
            bulk: true,
          },
        });

        successCount++;
        results.push({ id: uuid, success: true });
      } catch (error: any) {
        failedCount++;
        results.push({
          id: uuid,
          success: false,
          message: error.message || 'Gagal menyetujui dokumen.',
        });
      }
    }

    return { successCount, failedCount, results };
  }

  async bulkReject(uuids: string[], reason: string, userId: number) {
    if (!reason || reason.trim() === '') {
      throw new BadRequestException('Alasan penolakan tidak boleh kosong.');
    }

    let successCount = 0;
    let failedCount = 0;
    const results: Array<{ id: string; success: boolean; message?: string }> =
      [];

    for (const uuid of uuids) {
      try {
        const gateOperation = await this.prisma.gateOperation.findUnique({
          where: { uuid },
          include: {
            products: true,
            documentReferences: true,
          },
        });

        if (!gateOperation) {
          throw new NotFoundException('Gate operation tidak ditemukan.');
        }

        if (gateOperation.status !== 'PENDING') {
          throw new BadRequestException(
            'Operasi gerbang tidak dalam status PENDING.',
          );
        }

        const hasDocRefs =
          gateOperation.documentReferenceId ||
          (gateOperation.documentReferences &&
            gateOperation.documentReferences.length > 0);

        if (!hasDocRefs) {
          throw new BadRequestException('Dokumen referensi tidak ditemukan.');
        }

        await this.prisma.$transaction(async (tx) => {
          const prevStatus = gateOperation.status;

          // Update status to REJECTED
          await tx.gateOperation.update({
            where: { id: gateOperation.id },
            data: {
              status: 'REJECTED',
              verifiedById: userId,
              verifiedAt: new Date(),
              verificationNotes: reason,
            },
          });

          // Release Reservations
          if (
            prevStatus !== 'CANCELED' &&
            prevStatus !== 'VERIFIED' &&
            prevStatus !== 'REJECTED'
          ) {
            for (const p of gateOperation.products) {
              if (p.quantId) {
                await this.releaseQuantStock(
                  tx,
                  gateOperation.cardType,
                  p.quantId,
                  p.quantity,
                );
              }
            }
          }
        });

        // Record individual audit log
        await this.auditLogService.log({
          actorId: userId,
          action: 'GATE_OPERATION_REJECT',
          details: {
            operationUuid: uuid,
            reason,
            bulk: true,
          },
        });

        successCount++;
        results.push({ id: uuid, success: true });
      } catch (error: any) {
        failedCount++;
        results.push({
          id: uuid,
          success: false,
          message: error.message || 'Gagal menolak dokumen.',
        });
      }
    }

    return { successCount, failedCount, results };
  }
}
