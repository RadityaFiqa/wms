import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { OdooClient } from '../odoo/odoo-client';
import { OdooSessionManager } from '../odoo/odoo-session.manager';
import { getReconciledStockForQuants } from '@/core/utils/stock-reconciliation';
import { getSecondaryQty } from '@/core/utils/uom';
import {
  getCommodityCategory,
  getProductPrograms,
  isProductProgram,
  PRODUCT_PROGRAMS,
} from '@/core/utils/product-category';
import { getGudangName } from '@bulog-wms/schema';
import type {
  InventoryCommoditySummary,
  InventoryListItem,
  InventoryListSummary,
  SecondaryUnit,
} from '@bulog-wms/schema';

@Injectable()
export class InventoryService {
  private readonly logger = new Logger(InventoryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly odooClient: OdooClient,
    private readonly odooSessionManager: OdooSessionManager,
  ) {}

  /**
   * Synchronize inventory from Odoo for a specific active warehouse.
   */
  async syncOdooInventory(
    warehouseId: number,
    triggeredBy: string,
  ): Promise<{ success: boolean; syncedCount: number }> {
    // 1. Get active OdooAccount configuration for this warehouse
    const account = await this.prisma.odooAccount.findFirst({
      where: {
        warehouseId,
        isNonCommodity: false,
      },
      include: { warehouse: true },
    });

    if (!account) {
      throw new NotFoundException(
        'Akun Odoo untuk gudang aktif ini belum dikonfigurasi.',
      );
    }

    if (!account.isActive) {
      throw new BadRequestException('Akun Odoo untuk gudang ini tidak aktif.');
    }

    // Validate and refresh session upfront to get dynamic context
    await this.odooSessionManager.validateAndRefreshSession(account.id);
    const refreshedAccount = await this.prisma.odooAccount.findUnique({
      where: { id: account.id },
    });

    if (!refreshedAccount?.sessionId) {
      throw new BadRequestException('Session ID Odoo kosong setelah refresh.');
    }

    // Retrieve active Odoo user metadata dynamically using standard search_read on res.users
    let uid = 6900;
    let allowed_company_ids = [122];
    let current_company_id = 122;

    try {
      const userRes = await this.safeOdooCall(
        warehouseId,
        'res.users',
        'web_search_read',
        [],
        {
          domain: [['login', '=', account.username]],
          specification: {
            id: {},
            company_id: { fields: { display_name: {} } },
            company_ids: { fields: { display_name: {} } },
          },
          limit: 1,
        },
      );

      const userRecord = userRes?.records?.[0];
      if (userRecord) {
        uid = userRecord.id;
        current_company_id = userRecord.company_id?.id || 122;
        allowed_company_ids = Array.isArray(userRecord.company_ids)
          ? userRecord.company_ids.map((c: any) => c.id).filter(Boolean)
          : [current_company_id];
      }
    } catch (err: any) {
      this.logger.warn(
        `Gagal mengambil informasi user dari res.users: ${err.message}. Menggunakan default context.`,
      );
    }

    const context = {
      lang: 'id_ID',
      tz: 'Asia/Makassar',
      uid,
      allowed_company_ids,
      bin_size: true,
      current_company_id,
    };

    // 2. Fetch all products from Odoo directly
    let productResponse: any;
    try {
      productResponse = await this.safeOdooCall(
        warehouseId,
        'product.product',
        'web_search_read',
        [],
        {
          specification: {
            priority: {},
            default_code: {},
            barcode: {},
            name: {},
            is_published: {},
            product_template_variant_value_ids: {
              fields: { display_name: {} },
            },
            company_id: { fields: { display_name: {} } },
            lst_price: {},
            standard_price: {},
            categ_id: { fields: { display_name: {} } },
            product_tag_ids: { fields: { display_name: {} } },
            additional_product_tag_ids: { fields: { display_name: {} } },
            ribbon_id: { fields: { display_name: {} } },
            type: {},
            uom_id: { fields: { display_name: {} } },
            sh_secondary_uom_onhand: {},
            sh_secondary_uom_forecasted: {},
            sh_secondary_uom_id: { fields: { display_name: {} } },
            product_tmpl_id: { fields: {} },
            active: {},
          },
          offset: 0,
          order: '',
          limit: 5000,
          context,
          count_limit: 10001,
          domain: [],
        },
      );
    } catch (err: any) {
      await this.prisma.odooAccount
        .update({
          where: { id: account.id },
          data: {
            lastSyncInventoryAt: new Date(),
            lastSyncInventoryStatus: 'FAILED',
            lastSyncInventoryError: `Gagal memanggil API product.product: ${err.message}`,
            lastSyncInventoryBy: triggeredBy,
          },
        })
        .catch((e) => console.error('Failed to log sync status error', e));
      throw new BadRequestException(
        `Gagal memanggil API Odoo product.product: ${err.message}`,
      );
    }

    const products = productResponse?.records || [];

    // 3. Fetch all locations from Odoo directly
    let locationResponse: any;
    try {
      locationResponse = await this.safeOdooCall(
        warehouseId,
        'stock.location',
        'web_search_read',
        [],
        {
          specification: {
            company_id: { fields: { display_name: {} } },
            triger_compute: {},
            branch_id: { fields: { display_name: {} } },
            warehouse_id: { fields: { display_name: {} } },
            active: {},
            complete_name: {},
            qty_on_hand: {},
            usage: {},
            barcode: {},
            posx: {},
            posy: {},
            posz: {},
            sizex: {},
            sizey: {},
            sizez: {},
            tag_ids: { fields: { display_name: {}, color: {} } },
          },
          offset: 0,
          order: '',
          limit: 5000,
          context: {
            ...context,
            params: {
              action: 2693,
              model: 'stock.location',
              view_type: 'list',
              cids: current_company_id,
              menu_id: 2090,
            },
            create: false,
            delete: false,
            edit: false,
          },
          count_limit: 10001,
          domain: [
            '&',
            '&',
            ['usage', '=', 'internal'],
            ['access_user_ids', 'in', [uid]],
            ['usage', '=', 'internal'],
          ],
        },
      );
    } catch (err: any) {
      await this.prisma.odooAccount
        .update({
          where: { id: account.id },
          data: {
            lastSyncInventoryAt: new Date(),
            lastSyncInventoryStatus: 'FAILED',
            lastSyncInventoryError: `Gagal memanggil API stock.location: ${err.message}`,
            lastSyncInventoryBy: triggeredBy,
          },
        })
        .catch((e) => console.error('Failed to log sync status error', e));
      throw new BadRequestException(
        `Gagal memanggil API Odoo stock.location: ${err.message}`,
      );
    }

    const locations = locationResponse?.records || [];

    // 4. Fetch quants from Odoo in batch
    const domain = [
      ['quantity', '>=', 0.01],
      ['product_id.type', '=', 'product'],
      ['location_id.usage', '=', 'internal'],
    ];

    const specification = {
      id: {}, // Direct Odoo quant ID
      product_id: {
        fields: {
          display_name: {},
          default_code: {},
          uom_id: {
            fields: {
              display_name: {},
            },
          },
        },
      },
      location_id: {
        fields: {
          display_name: {},
        },
      },
      lot_id: {
        fields: {
          display_name: {},
        },
      },
      quantity: {},
      reserved_quantity: {},
      available_quantity: {},
      sh_secondary_unit_qty: {},
    };

    let response: any;
    try {
      response = await this.safeOdooCall(
        warehouseId,
        'stock.quant',
        'web_search_read',
        [],
        {
          domain,
          specification,
          limit: 5000,
        },
      );
    } catch (err: any) {
      await this.prisma.odooAccount
        .update({
          where: { id: account.id },
          data: {
            lastSyncInventoryAt: new Date(),
            lastSyncInventoryStatus: 'FAILED',
            lastSyncInventoryError: `Gagal memanggil API stock.quant: ${err.message}`,
            lastSyncInventoryBy: triggeredBy,
          },
        })
        .catch((e) => console.error('Failed to log sync status error', e));
      throw new BadRequestException(
        `Gagal memanggil API Odoo stock.quant: ${err.message}`,
      );
    }

    const records = response?.records || [];

    try {
      // 5. DB Transaction to save results locally
      await this.prisma.$transaction(
        async (tx) => {
          await this.saveInventorySyncData(
            tx,
            warehouseId,
            products,
            locations,
            records,
          );
        },
        { timeout: 900_000 },
      );

      console.log(`completed`);

      const finishedAt = new Date();
      await this.prisma.odooAccount.update({
        where: { id: account.id },
        data: {
          lastSyncInventoryAt: finishedAt,
          lastSyncInventoryStatus: 'SUCCESS',
          lastSyncInventoryError: null,
          lastSyncInventoryBy: triggeredBy,
          lastSyncInventoryCount: records.length,
        },
      });

      return {
        success: true,
        syncedCount: records.length,
      };
    } catch (err: any) {
      await this.prisma.odooAccount
        .update({
          where: { id: account.id },
          data: {
            lastSyncInventoryAt: new Date(),
            lastSyncInventoryStatus: 'FAILED',
            lastSyncInventoryError: `Gagal menyimpan ke database: ${err.message}`,
            lastSyncInventoryBy: triggeredBy,
          },
        })
        .catch((e) => console.error('Failed to log sync status error', e));
      throw err;
    }
  }

  public async saveInventorySyncData(
    tx: any,
    warehouseId: number,
    products: any[],
    locations: any[],
    records: any[], // quants
  ) {
    // --- Batch Sync Products ---
    const allProductIds = products.map((p: any) => p.id);
    const existingInv = await tx.inventory.findMany({
      where: { id: { in: allProductIds } },
      select: { id: true, sku: true, name: true, uom: true },
    });
    const existingMap = new Map<number, (typeof existingInv)[number]>(
      existingInv.map((p) => [p.id, p]),
    );

    const productsToCreate: any[] = [];
    const productsToUpdate: any[] = [];

    for (const record of products) {
      const odooProdId = record.id;
      const rawSku = record.default_code;
      const productName =
        record.name || record.display_name || 'Unnamed Product';
      const sku =
        rawSku && typeof rawSku === 'string' && rawSku.trim() !== ''
          ? rawSku.trim()
          : `OP-${odooProdId}`;
      const uom = record.uom_id?.display_name || 'Unit';

      const existing = existingMap.get(odooProdId);
      if (!existing) {
        productsToCreate.push({
          id: odooProdId,
          sku,
          name: productName,
          uom,
        });
      } else if (
        existing.sku !== sku ||
        existing.name !== productName ||
        existing.uom !== uom
      ) {
        productsToUpdate.push({
          id: odooProdId,
          sku,
          name: productName,
          uom,
        });
      }
    }

    if (productsToCreate.length > 0) {
      await tx.inventory.createMany({
        data: productsToCreate,
        skipDuplicates: true,
      });
    }

    for (const item of productsToUpdate) {
      await tx.inventory.update({
        where: { id: item.id },
        data: {
          sku: item.sku,
          name: item.name,
          uom: item.uom,
        },
      });
    }

    // Safety check: process any products from stock.quant records that might not be in the products list
    const quantProductIds = records
      .map((r: any) => r.product_id?.id)
      .filter(Boolean);
    const finalExistingInv = await tx.inventory.findMany({
      where: { id: { in: quantProductIds } },
      select: { id: true },
    });
    const finalExistingInvIds = new Set(finalExistingInv.map((p) => p.id));

    for (const record of records) {
      const odooProd = record.product_id;
      if (!odooProd || finalExistingInvIds.has(odooProd.id)) continue;

      const odooProdId = odooProd.id;
      const rawSku = odooProd.default_code;
      const productName = odooProd.display_name || 'Unnamed Product';
      const sku =
        rawSku && typeof rawSku === 'string' && rawSku.trim() !== ''
          ? rawSku.trim()
          : `OP-${odooProdId}`;
      const uom = odooProd.uom_id?.display_name || 'Unit';

      await tx.inventory.upsert({
        where: { id: odooProdId },
        update: {
          sku,
          name: productName,
          uom,
        },
        create: {
          id: odooProdId,
          sku,
          name: productName,
          uom,
        },
      });
      finalExistingInvIds.add(odooProdId);
    }

    // --- Batch Sync Locations ---
    const allLocIds = locations.map((l: any) => l.id);
    const existingLocs = await tx.location.findMany({
      where: { id: { in: allLocIds } },
      select: { id: true, displayName: true, warehouseId: true },
    });
    const existingLocMap = new Map<number, (typeof existingLocs)[number]>(
      existingLocs.map((l) => [l.id, l]),
    );

    const locsToCreate: any[] = [];
    const locsToUpdate: any[] = [];

    for (const record of locations) {
      const odooLocId = record.id;
      const displayName =
        record.complete_name || record.display_name || 'Unnamed Location';

      const existing = existingLocMap.get(odooLocId);
      if (!existing) {
        locsToCreate.push({
          id: odooLocId,
          displayName,
          warehouseId,
        });
      } else if (
        existing.displayName !== displayName ||
        existing.warehouseId !== warehouseId
      ) {
        locsToUpdate.push({
          id: odooLocId,
          displayName,
          warehouseId,
        });
      }
    }

    if (locsToCreate.length > 0) {
      await tx.location.createMany({
        data: locsToCreate,
        skipDuplicates: true,
      });
    }

    for (const item of locsToUpdate) {
      await tx.location.update({
        where: { id: item.id },
        data: {
          displayName: item.displayName,
          warehouseId: item.warehouseId,
        },
      });
    }

    // Safety check: collect unique locations from stock.quant records and Upsert them
    const quantLocIds = records
      .map((r: any) => r.location_id?.id)
      .filter(Boolean);
    const finalExistingLoc = await tx.location.findMany({
      where: { id: { in: quantLocIds } },
      select: { id: true },
    });
    const finalExistingLocIds = new Set(finalExistingLoc.map((l) => l.id));

    const uniqueQuantLocations = new Map<number, string>();
    for (const record of records) {
      const odooLoc = record.location_id;
      if (odooLoc && !finalExistingLocIds.has(odooLoc.id)) {
        uniqueQuantLocations.set(
          odooLoc.id,
          odooLoc.display_name || 'Unnamed Location',
        );
      }
    }

    for (const [odooLocId, displayName] of uniqueQuantLocations.entries()) {
      await tx.location.upsert({
        where: { id: odooLocId },
        update: {
          displayName,
        },
        create: {
          id: odooLocId,
          displayName,
          warehouseId,
        },
      });
    }

    // Re-query locations to get correct IDs inside this warehouse
    const allLocations = await tx.location.findMany({
      where: { warehouseId },
    });

    const locationIds = allLocations.map((l) => l.id);

    // Get existing quants in these locations
    const existingQuants = await tx.quant.findMany({
      where: {
        locationId: { in: locationIds },
      },
      select: { id: true },
    });
    const existingQuantIds = new Set<number>(
      existingQuants.map((q: any) => q.id),
    );

    // Prepare quants to create and update
    const quantsToCreate: any[] = [];
    const quantsToUpdate: any[] = [];
    const incomingQuantIds = new Set<number>();

    for (const record of records) {
      const odooProd = record.product_id;
      const odooLoc = record.location_id;
      if (!odooProd || !odooLoc || !record.id) continue;

      const odooProdId = odooProd.id;
      const odooLocId = odooLoc.id;
      const quantId = record.id;
      incomingQuantIds.add(quantId);

      const lotName = record.lot_id ? record.lot_id.display_name || null : null;
      const quantity = Number(record.quantity) || 0.0;
      const reservedQuantity = Number(record.reserved_quantity) || 0.0;
      const availableQuantity = Number(record.available_quantity) || 0.0;
      const secondaryUnitQty =
        record.sh_secondary_unit_qty !== undefined
          ? Number(record.sh_secondary_unit_qty) || 0.0
          : 0.0;

      const quantData = {
        id: quantId,
        inventoryId: odooProdId,
        locationId: odooLocId,
        quantity,
        reservedQuantity,
        availableQuantity,
        secondaryUnitQty,
        lotName,
      };

      if (existingQuantIds.has(quantId)) {
        quantsToUpdate.push(quantData);
      } else {
        quantsToCreate.push(quantData);
      }
    }

    // Update existing quants that are still present
    if (quantsToUpdate.length > 0) {
      await Promise.all(
        quantsToUpdate.map((quant) =>
          tx.quant.update({
            where: { id: quant.id },
            data: {
              inventoryId: quant.inventoryId,
              locationId: quant.locationId,
              quantity: quant.quantity,
              reservedQuantity: quant.reservedQuantity,
              availableQuantity: quant.availableQuantity,
              secondaryUnitQty: quant.secondaryUnitQty,
              lotName: quant.lotName,
            },
          }),
        ),
      );
    }

    // Set quants that are NOT in the incoming list to 0 quantity instead of deleting them,
    // to preserve their references in GateOperationProduct (due to ON DELETE SET NULL)
    const quantIdsToZero = [...existingQuantIds].filter(
      (id) => !incomingQuantIds.has(id),
    );
    if (quantIdsToZero.length > 0) {
      await tx.quant.updateMany({
        where: {
          id: { in: quantIdsToZero },
        },
        data: {
          quantity: 0.0,
          reservedQuantity: 0.0,
          availableQuantity: 0.0,
          secondaryUnitQty: 0.0,
        },
      });
    }

    // Bulk Insert new Quants
    if (quantsToCreate.length > 0) {
      await tx.quant.createMany({
        data: quantsToCreate,
        skipDuplicates: true,
      });
    }
  }

  /**
   * Find paginated inventory list for active warehouse, including summary totals.
   */
  async findAll(
    warehouseId: number,
    query: {
      search?: string;
      page?: number;
      limit?: number;
      category?: string;
      /** Gudang (building) such as "GBB 01" */
      gudang?: string;
    },
  ) {
    // Every quant/location condition below is scoped to the chosen gudang
    const locationWhere = this.locationWhere(warehouseId, query.gudang);
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 10;
    const skip = (page - 1) * limit;

    const where: any = {
      quants: {
        some: {
          location: locationWhere,
          quantity: {
            gt: 0,
          },
        },
      },
    };

    where.AND = [];
    if (query.search) {
      where.AND.push({
        OR: [
          { name: { contains: query.search, mode: 'insensitive' } },
          { sku: { contains: query.search, mode: 'insensitive' } },
        ],
      });
    }
    if (query.category) {
      const category = query.category.trim().toUpperCase();
      // A program (SPHP) can be anywhere in the name, a commodity is its first word
      where.AND.push(
        isProductProgram(category)
          ? { name: { contains: category, mode: 'insensitive' } }
          : {
              OR: [
                { name: { startsWith: `${category} `, mode: 'insensitive' } },
                { name: { equals: category, mode: 'insensitive' } },
              ],
            },
      );
    }

    // 1. Query paginated list (ordered by name, so products of one commodity stay together)
    const [total, data] = await Promise.all([
      this.prisma.inventory.count({ where }),
      this.prisma.inventory.findMany({
        where,
        skip,
        take: limit,
        orderBy: { name: 'asc' },
        include: {
          quants: {
            where: {
              location: locationWhere,
              quantity: {
                gt: 0,
              },
            },
            include: {
              location: true,
            },
          },
        },
      }),
    ]);

    const formattedData = data.map((inv) => {
      const quants = inv.quants || [];

      let totalQty = 0;
      let totalAvailable = 0;
      let secondaryQuantity: number | null = null;
      let secondaryUnit: SecondaryUnit | null = null;
      const uniqueLocationIds = new Set<number>();

      for (const q of quants) {
        totalQty += q.quantity;
        totalAvailable += q.availableQuantity;
        uniqueLocationIds.add(q.locationId);

        const secondary = getSecondaryQty(
          q.quantity,
          q.secondaryUnitQty,
          inv.uom,
        );
        if (secondary) {
          secondaryUnit = secondary.unit;
          secondaryQuantity = (secondaryQuantity ?? 0) + secondary.qty;
        }
      }

      const item: InventoryListItem = {
        uuid: inv.uuid,
        sku: inv.sku,
        name: inv.name,
        uom: inv.uom || 'Unit',
        totalQuantity: totalQty,
        totalAvailable: totalAvailable,
        locationCount: uniqueLocationIds.size,
        category: getCommodityCategory(inv.name),
        secondaryQuantity,
        secondaryUnit,
      };
      return item;
    });

    // 2. Query summary statistics for the ENTIRE warehouse
    const activeProducts = await this.prisma.quant.groupBy({
      by: ['inventoryId'],
      where: {
        location: locationWhere,
        quantity: { gt: 0 },
      },
    });

    const [summaryLocations, quantAggregates, stockQuants, gudangs] = await Promise.all([
      this.prisma.location.count({
        where: locationWhere,
      }),
      this.prisma.quant.aggregate({
        where: {
          location: locationWhere,
        },
        _sum: {
          quantity: true,
          reservedQuantity: true,
          availableQuantity: true,
        },
      }),
      // Mixed UoMs can't be summed, so the stock is also totalled per secondary unit
      this.prisma.quant.findMany({
        where: { location: locationWhere, quantity: { gt: 0 } },
        select: {
          inventoryId: true,
          locationId: true,
          quantity: true,
          availableQuantity: true,
          secondaryUnitQty: true,
          inventory: { select: { name: true, uom: true } },
        },
      }),
      // Gudang options always cover the whole warehouse
      this.listGudangs(warehouseId),
    ]);

    const secondaryByUnit = new Map<SecondaryUnit, number>();
    const commodityMap = new Map<
      string,
      {
        products: Set<number>;
        locations: Set<number>;
        units: Set<string>;
        quantity: number;
        available: number;
      }
    >();
    const programs = new Set<string>();

    for (const q of stockQuants) {
      const secondary = getSecondaryQty(
        q.quantity,
        q.secondaryUnitQty,
        q.inventory.uom,
      );
      if (secondary) {
        secondaryByUnit.set(
          secondary.unit,
          (secondaryByUnit.get(secondary.unit) || 0) + secondary.qty,
        );
      }

      // Per commodity in Kg/L when possible, else in the product UoM
      const category = getCommodityCategory(q.inventory.name);
      const entry = commodityMap.get(category) || {
        products: new Set<number>(),
        locations: new Set<number>(),
        units: new Set<string>(),
        quantity: 0,
        available: 0,
      };
      entry.products.add(q.inventoryId);
      entry.locations.add(q.locationId);
      if (secondary) {
        entry.units.add(secondary.unit);
        entry.quantity += secondary.qty;
        entry.available += q.availableQuantity * (secondary.qty / q.quantity);
      } else {
        entry.units.add(q.inventory.uom || 'Unit');
        entry.quantity += q.quantity;
        entry.available += q.availableQuantity;
      }
      commodityMap.set(category, entry);

      for (const program of getProductPrograms(q.inventory.name)) {
        programs.add(program);
      }
    }

    const commodities: InventoryCommoditySummary[] = Array.from(
      commodityMap.entries(),
    )
      .map(([category, e]) => {
        const unit = e.units.size === 1 ? Array.from(e.units)[0] : null;
        return {
          category,
          productCount: e.products.size,
          locationCount: e.locations.size,
          unit,
          quantity: unit ? e.quantity : null,
          available: unit ? e.available : null,
        };
      })
      .sort((a, b) => a.category.localeCompare(b.category));

    const summary: InventoryListSummary = {
      totalProducts: activeProducts.length,
      totalLocations: summaryLocations,
      totalQuantity: quantAggregates._sum.quantity || 0,
      totalReserved: quantAggregates._sum.reservedQuantity || 0,
      totalAvailable: quantAggregates._sum.availableQuantity || 0,
      secondaryTotals: (['Kg', 'L'] as const)
        .filter((unit) => secondaryByUnit.has(unit))
        .map((unit) => ({ unit, quantity: secondaryByUnit.get(unit)! })),
      commodities,
      programs: PRODUCT_PROGRAMS.filter((p) => programs.has(p)),
      gudangs,
    };

    return {
      data: formattedData,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
      summary,
    };
  }

  /**
   * Get detailed product inventory, grouped by locations and showing quants.
   */
  async findDetail(warehouseId: number, inventoryUuid: string, gudang?: string) {
    const inventory = await this.prisma.inventory.findUnique({
      where: { uuid: inventoryUuid },
      include: {
        quants: {
          where: {
            location: this.locationWhere(warehouseId, gudang),
            quantity: {
              gt: 0,
            },
          },
          include: {
            location: true,
          },
          orderBy: [{ location: { displayName: 'asc' } }, { lotName: 'asc' }],
        },
      },
    });

    if (!inventory) {
      throw new NotFoundException('Inventory tidak ditemukan.');
    }

    const reconciledStockMap = await getReconciledStockForQuants(
      this.prisma,
      warehouseId,
      inventory.id,
    );

    const locationsMap = new Map<
      string,
      {
        locationId: number;
        locationUuid: string;
        locationDisplayName: string;
        quants: any[];
      }
    >();

    for (const q of inventory.quants) {
      const loc = q.location;
      if (!locationsMap.has(loc.uuid)) {
        locationsMap.set(loc.uuid, {
          locationId: loc.id,
          locationUuid: loc.uuid,
          locationDisplayName: loc.displayName,
          quants: [],
        });
      }

      locationsMap.get(loc.uuid)!.quants.push({
        id: q.id,
        uuid: q.uuid,
        locationId: loc.id,
        lotName: q.lotName || '-',
        quantity: q.quantity,
        reservedQuantity: q.reservedQuantity,
        availableQuantity: reconciledStockMap.get(q.id) ?? q.availableQuantity,
        secondaryUnitQty: q.secondaryUnitQty || 0.0,
      });
    }

    return {
      product: {
        uuid: inventory.uuid,
        sku: inventory.sku,
        name: inventory.name,
        uom: inventory.uom || 'Unit',
      },
      locations: Array.from(locationsMap.values()),
    };
  }

  /** Locations of the warehouse, limited to one gudang ("GBB 01/...") when given */
  /**
   * Product picker list with products in stock at the given warehouse first
   * (sorted by name), followed by the remaining matching products. Each item
   * carries `stockInWarehouse` (on-hand quantity in this warehouse, 0 if none).
   */
  async findProductsInStockFirst(
    warehouseId: number,
    where: Prisma.InventoryWhereInput,
    take: number,
  ) {
    const stockedWhere: Prisma.QuantWhereInput = {
      location: { warehouseId },
      quantity: { gt: 0 },
    };

    const stocked = await this.prisma.inventory.findMany({
      where: { AND: [where, { quants: { some: stockedWhere } }] },
      orderBy: { name: 'asc' },
      take,
    });

    const stockedIds = stocked.map((p) => p.id);
    const others =
      stocked.length < take
        ? await this.prisma.inventory.findMany({
            where: { AND: [where, { id: { notIn: stockedIds } }] },
            orderBy: { name: 'asc' },
            take: take - stocked.length,
          })
        : [];

    const totals = stockedIds.length
      ? await this.prisma.quant.groupBy({
          by: ['inventoryId'],
          where: { ...stockedWhere, inventoryId: { in: stockedIds } },
          _sum: { quantity: true },
        })
      : [];
    const stockById = new Map(
      totals.map((t) => [t.inventoryId, t._sum.quantity ?? 0]),
    );

    return [
      ...stocked.map((p) => ({
        ...p,
        stockInWarehouse: stockById.get(p.id) ?? 0,
      })),
      ...others.map((p) => ({ ...p, stockInWarehouse: 0 })),
    ];
  }

  locationWhere(warehouseId: number, gudang?: string) {
    const name = gudang?.trim();
    return name
      ? { warehouseId, displayName: { startsWith: `${name}/` } }
      : { warehouseId };
  }

  /** Gudang with stock in the warehouse, e.g. ["GBB 01", "GBB 02", "GKP"] */
  async listGudangs(warehouseId: number): Promise<string[]> {
    const locations = await this.prisma.location.findMany({
      where: { warehouseId, quants: { some: { quantity: { gt: 0 } } } },
      select: { displayName: true },
    });
    return [...new Set(locations.map((l) => getGudangName(l.displayName)))].sort((a, b) =>
      a.localeCompare(b, 'id', { numeric: true }),
    );
  }

  /**
   * Safe call to Odoo Client that automatically refreshes session on Session Expired error.
   */
  private async safeOdooCall(
    warehouseId: number,
    model: string,
    method: string,
    args: any[] = [],
    kwargs: any = {},
  ): Promise<any> {
    const account = await this.prisma.odooAccount.findFirst({
      where: {
        warehouseId,
        isNonCommodity: false,
      },
    });

    if (!account) {
      throw new NotFoundException(
        'Akun Odoo untuk gudang aktif ini belum dikonfigurasi.',
      );
    }

    // 1. Validate session initially
    await this.odooSessionManager.validateAndRefreshSession(account.id);

    // Fetch the account again to get the fresh sessionId
    let refreshedAccount = await this.prisma.odooAccount.findUnique({
      where: { id: account.id },
    });

    if (!refreshedAccount?.sessionId || !refreshedAccount?.baseUrl) {
      throw new BadRequestException('Session ID Odoo kosong setelah refresh.');
    }

    const triedSessionId = refreshedAccount.sessionId;

    try {
      return await this.odooClient.call(
        refreshedAccount.baseUrl,
        triedSessionId,
        {
          model,
          method,
          args,
          kwargs,
        },
      );
    } catch (err: any) {
      const isSessionExpired =
        err.message.includes('Session expired') ||
        err.message.includes('Session Expired') ||
        err.message.includes('SessionExpiredException') ||
        err.message.includes('session expired');

      if (isSessionExpired) {
        // Query database again to see if session has changed in the meantime
        const currentAccount = await this.prisma.odooAccount.findUnique({
          where: { id: account.id },
        });

        const latestSessionId = currentAccount?.sessionId;
        if (latestSessionId && latestSessionId !== triedSessionId) {
          this.logger.log(
            `Session Odoo untuk gudang ${account.warehouseId} telah diperbarui oleh proses lain. Mencoba ulang dengan session baru...`,
          );
          return await this.odooClient.call(
            currentAccount.baseUrl,
            latestSessionId,
            {
              model,
              method,
              args,
              kwargs,
            },
          );
        }

        this.logger.log(
          `Session Odoo untuk gudang ${account.warehouseId} kedaluwarsa. Melakukan refresh session...`,
        );
        // Force refresh session
        await this.odooSessionManager.invalidateSession(account.id);
        await this.odooSessionManager.validateAndRefreshSession(account.id);

        refreshedAccount = await this.prisma.odooAccount.findUnique({
          where: { id: account.id },
        });

        if (refreshedAccount?.sessionId) {
          // Retry call once
          return await this.odooClient.call(
            refreshedAccount.baseUrl,
            refreshedAccount.sessionId,
            {
              model,
              method,
              args,
              kwargs,
            },
          );
        }
      }

      throw err;
    }
  }
}
