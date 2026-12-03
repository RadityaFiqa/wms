import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '@/core/prisma/prisma.service';
import { WarehouseContextService } from '@/core/warehouse-context/warehouse-context.service';
import { getLocalEndOfDay, getLocalStartOfDay } from '@/core/utils/date';
import {
  internalTransferKind,
  type InternalTransferQueryInput,
  type InternalTransferRow,
} from '@bulog-wms/schema';

/**
 * Laporan Mutasi, tab Internal: done Odoo internal transfers in the period,
 * one row per effective move line (real stack, lot and WMS operation), falling
 * back to the document header locations when a product has no move lines.
 * CT/CR-origin documents are "Internal Lain", the rest move between stacks.
 */
@Injectable()
export class ReportsInternalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warehouseContext: WarehouseContextService,
  ) {}

  async getInternalTransfers(
    warehouseId: number,
    query: InternalTransferQueryInput,
  ): Promise<InternalTransferRow[]> {
    const timezone = this.warehouseContext.getTimezone();
    const start = getLocalStartOfDay(query.startDate, timezone);
    const end = getLocalEndOfDay(query.endDate, timezone);
    if (start > end) {
      throw new BadRequestException('Start date tidak boleh setelah End date.');
    }

    let inventoryId: number | undefined;
    if (query.productId) {
      const product = await this.prisma.inventory.findUnique({
        where: { uuid: query.productId },
        select: { id: true },
      });
      if (!product) return [];
      inventoryId = product.id;
    }

    const docs = await this.prisma.documentReference.findMany({
      where: {
        warehouseId,
        pickingTypeCode: 'internal',
        state: 'done',
        dateDone: { gte: start, lte: end },
        ...(inventoryId ? { items: { some: { inventoryId } } } : {}),
      },
      orderBy: { dateDone: 'desc' },
      select: {
        uuid: true,
        documentNumber: true,
        origin: true,
        dateDone: true,
        sourceLocationName: true,
        destinationLocationName: true,
        items: {
          select: { id: true, inventoryId: true, productName: true, uom: true, quantity: true },
        },
        moveLines: {
          select: {
            documentReferenceItemId: true,
            inventoryId: true,
            pickingName: true,
            lotName: true,
            sourceLocationName: true,
            destinationLocationName: true,
            quantity: true,
          },
          orderBy: { id: 'asc' },
        },
      },
    });

    const inventoryIds = new Set<number>();
    for (const doc of docs) for (const item of doc.items) inventoryIds.add(item.inventoryId);
    const products = await this.prisma.inventory.findMany({
      where: { id: { in: [...inventoryIds] } },
      select: { id: true, uuid: true, sku: true, name: true, uom: true },
    });
    const productById = new Map(products.map((p) => [p.id, p]));

    const rows: InternalTransferRow[] = [];
    for (const doc of docs) {
      for (const item of doc.items) {
        if (inventoryId && item.inventoryId !== inventoryId) continue;
        const product = productById.get(item.inventoryId);
        const base = {
          documentUuid: doc.uuid,
          documentNumber: doc.documentNumber,
          origin: doc.origin,
          date: (doc.dateDone ?? new Date()).toISOString(),
          documentSource: doc.sourceLocationName,
          documentDestination: doc.destinationLocationName,
          product: {
            uuid: product?.uuid ?? null,
            sku: product?.sku ?? '',
            name: product?.name ?? item.productName,
            uom: product?.uom ?? item.uom,
          },
          kind: internalTransferKind(doc.origin),
        };
        const lines = doc.moveLines.filter((l) => l.documentReferenceItemId === item.id);
        if (lines.length === 0) {
          rows.push({
            ...base,
            pickingName: null,
            lotName: null,
            sourceLocation: doc.sourceLocationName,
            destinationLocation: doc.destinationLocationName,
            quantity: item.quantity,
          });
          continue;
        }
        for (const line of lines) {
          rows.push({
            ...base,
            pickingName: line.pickingName,
            lotName: line.lotName,
            sourceLocation: line.sourceLocationName,
            destinationLocation: line.destinationLocationName,
            quantity: line.quantity,
          });
        }
      }
    }
    return rows;
  }

  async generateInternalCsv(warehouseId: number, query: InternalTransferQueryInput): Promise<string> {
    const rows = await this.getInternalTransfers(warehouseId, query);
    const timezone = this.warehouseContext.getTimezone();
    const cell = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const fmtDate = (iso: string) =>
      new Intl.DateTimeFormat('id-ID', {
        timeZone: timezone,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(iso));

    let csv = '﻿'; // UTF-8 BOM so Excel opens it with the right encoding
    csv +=
      'Tanggal,No. Dokumen,Asal Dokumen,Jenis,Dokumen Dari,Dokumen Ke,SKU,Nama Produk,Operasi Move Line,Lot,Move Line Dari,Move Line Ke,Qty,UOM\n';
    for (const r of rows) {
      csv += [
        cell(fmtDate(r.date)),
        cell(r.documentNumber),
        cell(r.origin),
        cell(r.kind === 'STACK' ? 'Antar Tumpukan' : 'Internal Lain (CT/CR)'),
        cell(r.documentSource),
        cell(r.documentDestination),
        cell(r.product.sku),
        cell(r.product.name),
        cell(r.pickingName),
        cell(r.lotName),
        cell(r.sourceLocation),
        cell(r.destinationLocation),
        r.quantity,
        cell(r.product.uom),
      ].join(',');
      csv += '\n';
    }
    return csv;
  }
}
