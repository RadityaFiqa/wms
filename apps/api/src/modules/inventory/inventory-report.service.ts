import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '@/core/prisma/prisma.service';
import { WarehouseContextService } from '@/core/warehouse-context/warehouse-context.service';
import { InventoryService } from '@/modules/inventory/inventory.service';
import { getSecondaryQty } from '@/core/utils/uom';
import { getCommodityCategory, isProductProgram } from '@/core/utils/product-category';
import {
  getGudangName,
  splitLotName,
  type InventoryExportQueryInput,
  type SecondaryUnit,
} from '@bulog-wms/schema';

interface ReportLot {
  expDate: string | null;
  lot: string;
  qty: number;
  reserved: number;
  available: number;
  secQty: number | null;
}

interface ReportLocation {
  name: string;
  gudang: string;
  qty: number;
  secQty: number | null;
  lots: ReportLot[];
}

interface ReportProduct {
  sku: string;
  name: string;
  uom: string;
  category: string;
  secUnit: SecondaryUnit | null;
  qty: number;
  reserved: number;
  available: number;
  secQty: number | null;
  locations: ReportLocation[];
}

interface GudangSummary {
  gudang: string;
  products: number;
  locations: number;
  secondary: Record<SecondaryUnit, number>;
}

interface ReportData {
  title: string;
  warehouseName: string;
  gudang: string | null;
  filterLabel: string | null;
  printedAt: string;
  products: ReportProduct[];
  /** Qty per UoM across products, e.g. Pack 50 KG -> 36037.26 */
  totalsByUom: Map<string, number>;
  /** UoMs that convert to Kg/L (the others, like Lembar, are listed apart) */
  uomsWithSecondary: Set<string>;
  secondaryTotals: Record<SecondaryUnit, number>;
  gudangs: GudangSummary[];
}

/** Drop floating point noise from summed quantities (28246.260000000002) */
const round = (n: number) => Math.round(n * 10000) / 10000;
const roundOrNull = (n: number | null) => (n === null ? null : round(n));

const naturalCompare = (a: string, b: string) =>
  a.localeCompare(b, 'id', { numeric: true, sensitivity: 'base' });

/** 28246.26 -> "28.246,26" */
const fmt = (value: number | null | undefined, maxDecimals = 2) =>
  value === null || value === undefined
    ? '-'
    : new Intl.NumberFormat('id-ID', { maximumFractionDigits: maxDecimals }).format(value);

// PDF palette, matching the Laporan Stok Gudang layout
const COLOR = {
  title: '#0f172a',
  muted: '#64748b',
  bar: '#1f4e79',
  header: '#dbe9f6',
  subtotal: '#eef2f7',
  total: '#fdf2c4',
  border: '#b6c2d1',
  text: '#1e293b',
};

/**
 * Laporan Stok (inventory) exports: PDF and Excel with a summary per product
 * (and per gudang) plus the detail per location and lot.
 */
@Injectable()
export class InventoryReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warehouseContext: WarehouseContextService,
    private readonly inventoryService: InventoryService,
  ) {}

  // -------------------------------------------------------------------------
  // Data
  // -------------------------------------------------------------------------

  async buildReport(warehouseId: number, query: InventoryExportQueryInput): Promise<ReportData> {
    const gudang = query.gudang?.trim() || null;
    const locationWhere = this.inventoryService.locationWhere(warehouseId, gudang ?? undefined);

    const where: any = {
      quants: { some: { location: locationWhere, quantity: { gt: 0 } } },
      AND: [] as any[],
    };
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

    const [warehouse, inventories] = await Promise.all([
      this.prisma.warehouse.findUnique({ where: { id: warehouseId }, select: { name: true } }),
      this.prisma.inventory.findMany({
        where,
        orderBy: { name: 'asc' },
        include: {
          quants: {
            where: { location: locationWhere, quantity: { gt: 0 } },
            include: { location: { select: { displayName: true } } },
          },
        },
      }),
    ]);
    const warehouseName = warehouse?.name || 'Gudang WMS';

    const totalsByUom = new Map<string, number>();
    const uomsWithSecondary = new Set<string>();
    const secondaryTotals: Record<SecondaryUnit, number> = { Kg: 0, L: 0 };
    const gudangMap = new Map<
      string,
      { products: Set<string>; locations: Set<string>; secondary: Record<SecondaryUnit, number> }
    >();

    const products: ReportProduct[] = inventories.map((inv) => {
      const uom = inv.uom || 'Unit';
      const byLocation = new Map<string, ReportLocation>();
      let secUnit: SecondaryUnit | null = null;
      const product: ReportProduct = {
        sku: inv.sku,
        name: inv.name,
        uom,
        category: getCommodityCategory(inv.name),
        secUnit: null,
        qty: 0,
        reserved: 0,
        available: 0,
        secQty: null,
        locations: [],
      };

      for (const q of inv.quants) {
        const name = q.location.displayName;
        const gudangName = getGudangName(name);
        const secondary = getSecondaryQty(q.quantity, q.secondaryUnitQty, inv.uom);
        if (secondary) secUnit = secondary.unit;
        const { expDate, lot } = splitLotName(q.lotName);

        let loc = byLocation.get(name);
        if (!loc) {
          loc = { name, gudang: gudangName, qty: 0, secQty: null, lots: [] };
          byLocation.set(name, loc);
        }
        loc.qty += q.quantity;
        if (secondary) loc.secQty = (loc.secQty ?? 0) + secondary.qty;
        loc.lots.push({
          expDate,
          lot,
          qty: q.quantity,
          reserved: q.reservedQuantity,
          available: q.availableQuantity,
          secQty: secondary?.qty ?? null,
        });

        product.qty += q.quantity;
        product.reserved += q.reservedQuantity;
        product.available += q.availableQuantity;
        if (secondary) product.secQty = (product.secQty ?? 0) + secondary.qty;

        const g = gudangMap.get(gudangName) ?? {
          products: new Set<string>(),
          locations: new Set<string>(),
          secondary: { Kg: 0, L: 0 },
        };
        g.products.add(inv.uuid);
        g.locations.add(name);
        if (secondary) g.secondary[secondary.unit] += secondary.qty;
        gudangMap.set(gudangName, g);
      }

      product.secUnit = secUnit;
      product.qty = round(product.qty);
      product.reserved = round(product.reserved);
      product.available = round(product.available);
      product.secQty = roundOrNull(product.secQty);
      for (const loc of byLocation.values()) {
        loc.qty = round(loc.qty);
        loc.secQty = roundOrNull(loc.secQty);
      }
      product.locations = [...byLocation.values()].sort((a, b) => naturalCompare(a.name, b.name));
      for (const loc of product.locations) {
        loc.lots.sort(
          (a, b) => naturalCompare(a.expDate || '9999', b.expDate || '9999') || naturalCompare(a.lot, b.lot),
        );
      }
      totalsByUom.set(uom, round((totalsByUom.get(uom) || 0) + product.qty));
      if (product.secUnit) uomsWithSecondary.add(uom);
      if (product.secUnit && product.secQty !== null) {
        secondaryTotals[product.secUnit] = round(secondaryTotals[product.secUnit] + product.secQty);
      }
      return product;
    });

    const filterParts = [
      query.category ? `Komoditas: ${query.category.toUpperCase()}` : null,
      query.search ? `Pencarian: "${query.search}"` : null,
    ].filter(Boolean);

    const timezone = this.warehouseContext.getTimezone() || 'Asia/Makassar';
    const printedAt = new Intl.DateTimeFormat('id-ID', {
      timeZone: timezone,
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());

    return {
      title: gudang ? `LAPORAN STOK ${gudang.toUpperCase()}` : `LAPORAN STOK ${warehouseName.toUpperCase()}`,
      warehouseName,
      gudang,
      filterLabel: filterParts.length ? filterParts.join('  |  ') : null,
      printedAt,
      products,
      totalsByUom,
      uomsWithSecondary,
      secondaryTotals,
      gudangs: [...gudangMap.entries()]
        .map(([name, g]) => ({
          gudang: name,
          products: g.products.size,
          locations: g.locations.size,
          secondary: g.secondary,
        }))
        .sort((a, b) => naturalCompare(a.gudang, b.gudang)),
    };
  }

  /** "36.037,26 Pack 50 KG + 17.545 Pack 10 KG = 1.977.313 Kg (± 1.977,31 ton)" */
  private totalSentence(data: ReportData): string {
    const entries = [...data.totalsByUom.entries()];
    const convertible = entries.filter(([uom]) => data.uomsWithSecondary.has(uom));
    const others = entries.filter(([uom]) => !data.uomsWithSecondary.has(uom));
    const secondary: string[] = [];
    if (data.secondaryTotals.Kg) {
      secondary.push(`${fmt(data.secondaryTotals.Kg)} Kg (± ${fmt(data.secondaryTotals.Kg / 1000)} ton)`);
    }
    if (data.secondaryTotals.L) secondary.push(`${fmt(data.secondaryTotals.L)} L`);
    const list = (items: Array<[string, number]>) => items.map(([uom, qty]) => `${fmt(qty)} ${uom}`).join(' + ');
    let sentence = convertible.length ? list(convertible) : '';
    if (secondary.length) sentence += ` = ${secondary.join(' + ')}`;
    // Units without a weight/volume (Lembar, Unit) can't join the Kg total
    if (others.length) sentence += `${sentence ? '; ditambah ' : ''}${list(others)}`;
    return sentence || '-';
  }

  private fileBaseName(data: ReportData) {
    const scope = (data.gudang || data.warehouseName).replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
    const date = new Date().toISOString().slice(0, 10);
    return `Laporan-Stok-${scope}-${date}`;
  }

  // -------------------------------------------------------------------------
  // PDF
  // -------------------------------------------------------------------------

  async generatePdf(warehouseId: number, query: InventoryExportQueryInput) {
    const data = await this.buildReport(warehouseId, query);
    const buffer = await this.renderPdf(data);
    return { buffer, filename: `${this.fileBaseName(data)}.pdf` };
  }

  private renderPdf(data: ReportData): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const M = 40;
      const doc = new PDFDocument({ size: 'A4', margins: { top: M, bottom: 50, left: M, right: M }, bufferPages: true });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const W = doc.page.width - M * 2;
      const BOTTOM = doc.page.height - 60;
      let y = M;

      type Cell = { text: string; align?: 'left' | 'right' | 'center'; bold?: boolean };
      type RowStyle = { fill?: string; color?: string; size?: number; bold?: boolean; padding?: number };

      const rowHeight = (cells: Cell[], widths: number[], style: RowStyle) => {
        const size = style.size ?? 8.5;
        const pad = style.padding ?? 4;
        let h = 0;
        cells.forEach((c, i) => {
          doc.font(c.bold || style.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
          h = Math.max(h, doc.heightOfString(c.text || ' ', { width: widths[i] - pad * 2 }));
        });
        return h + pad * 2;
      };

      const drawRow = (cells: Cell[], widths: number[], style: RowStyle = {}) => {
        const size = style.size ?? 8.5;
        const pad = style.padding ?? 4;
        const h = rowHeight(cells, widths, style);
        let x = M;
        if (style.fill) doc.save().rect(M, y, W, h).fill(style.fill).restore();
        cells.forEach((c, i) => {
          doc
            .lineWidth(0.5)
            .strokeColor(COLOR.border)
            .rect(x, y, widths[i], h)
            .stroke();
          doc
            .font(c.bold || style.bold ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(size)
            .fillColor(style.color ?? COLOR.text)
            .text(c.text, x + pad, y + pad, { width: widths[i] - pad * 2, align: c.align ?? 'left' });
          x += widths[i];
        });
        y += h;
        return h;
      };

      const sectionTitle = (text: string) => {
        if (y + 40 > BOTTOM) {
          doc.addPage();
          y = M;
        }
        doc.font('Helvetica-Bold').fontSize(11).fillColor(COLOR.title).text(text, M, y);
        y += 18;
      };

      const ensure = (needed: number, onNewPage?: () => void) => {
        if (y + needed > BOTTOM) {
          doc.addPage();
          y = M;
          onNewPage?.();
        }
      };

      // ---- Title
      doc.font('Helvetica-Bold').fontSize(16).fillColor(COLOR.title).text(data.title, M, y, { width: W, align: 'center' });
      y += 24;
      const meta = [
        `Warehouse: ${data.warehouseName}`,
        `Gudang: ${data.gudang ?? 'Semua gudang'}`,
        data.filterLabel,
        `Dicetak: ${data.printedAt}`,
      ]
        .filter(Boolean)
        .join('   |   ');
      doc.font('Helvetica').fontSize(8.5).fillColor(COLOR.muted).text(meta, M, y, { width: W, align: 'center' });
      y = doc.y + 16;

      if (data.products.length === 0) {
        doc.font('Helvetica').fontSize(10).fillColor(COLOR.muted).text('Tidak ada stok untuk filter ini.', M, y, {
          width: W,
          align: 'center',
        });
      }

      // ---- Ringkasan per Gudang (only when printing every gudang)
      if (!data.gudang && data.gudangs.length > 1) {
        sectionTitle('Ringkasan per Gudang');
        const gw = [30, 185, 80, 80, W - 375];
        const hasL = data.gudangs.some((g) => g.secondary.L > 0);
        drawRow(
          [
            { text: 'No', align: 'center' },
            { text: 'Gudang' },
            { text: 'Produk', align: 'right' },
            { text: 'Lokasi', align: 'right' },
            { text: hasL ? 'Kg / L' : 'Kg', align: 'right' },
          ],
          gw,
          { fill: COLOR.bar, color: '#ffffff', bold: true },
        );
        data.gudangs.forEach((g, i) => {
          ensure(20);
          const sec = [g.secondary.Kg ? `${fmt(g.secondary.Kg)} Kg` : null, g.secondary.L ? `${fmt(g.secondary.L)} L` : null]
            .filter(Boolean)
            .join(' + ');
          drawRow(
            [
              { text: String(i + 1), align: 'center' },
              { text: g.gudang },
              { text: fmt(g.products), align: 'right' },
              { text: fmt(g.locations), align: 'right' },
              { text: sec || '-', align: 'right' },
            ],
            gw,
          );
        });
        y += 14;
      }

      // ---- Ringkasan per Produk
      if (data.products.length) {
        sectionTitle('Ringkasan per Produk');
        const sw = [28, W - 28 - 78 - 74 - 82, 78, 74, 82];
        const header = () =>
          drawRow(
            [
              { text: 'No', align: 'center' },
              { text: 'Produk' },
              { text: 'Qty', align: 'right' },
              { text: 'UOM' },
              { text: 'Kg / L', align: 'right' },
            ],
            sw,
            { fill: COLOR.bar, color: '#ffffff', bold: true },
          );
        header();
        data.products.forEach((p, i) => {
          ensure(rowHeight([{ text: p.name }], [sw[1]], {}) + 2, header);
          drawRow(
            [
              { text: String(i + 1), align: 'center' },
              { text: p.name },
              { text: fmt(p.qty), align: 'right' },
              { text: p.uom },
              { text: p.secQty !== null ? `${fmt(p.secQty)}${p.secUnit === 'L' ? ' L' : ''}` : '-', align: 'right' },
            ],
            sw,
          );
        });
        ensure(22);
        const totalSec = [
          data.secondaryTotals.Kg ? `${fmt(data.secondaryTotals.Kg)} Kg` : null,
          data.secondaryTotals.L ? `${fmt(data.secondaryTotals.L)} L` : null,
        ]
          .filter(Boolean)
          .join(' + ');
        drawRow(
          [
            { text: '' },
            { text: `TOTAL ${data.gudang ? data.gudang.toUpperCase() : 'GUDANG'}`, bold: true },
            { text: '' },
            { text: '' },
            { text: totalSec || '-', align: 'right', bold: true },
          ],
          sw,
          { fill: COLOR.header },
        );
        y += 4;
        doc.font('Helvetica').fontSize(8.5).fillColor(COLOR.text).text(`Total: ${this.totalSentence(data)}`, M + 4, y, { width: W - 8 });
        y = doc.y + 18;

        // ---- Rincian per Lokasi dan Lot
        sectionTitle('Rincian per Lokasi dan Lot');
        const dw = [100, 66, W - 100 - 66 - 92 - 82, 92, 82];

        data.products.forEach((p, idx) => {
          const secLabel = p.secUnit ?? 'Kg';
          const bar = (cont = false) =>
            drawRow([{ text: `${idx + 1}. ${p.name}${cont ? ' (lanjutan)' : ''}` }], [W], {
              fill: COLOR.bar,
              color: '#ffffff',
              bold: true,
              size: 8.5,
            });
          const head = () =>
            drawRow(
              [
                { text: 'Lokasi' },
                { text: 'Exp. Date' },
                { text: 'Lot / Batch' },
                { text: `Qty (${p.uom})`, align: 'right' },
                { text: secLabel, align: 'right' },
              ],
              dw,
              { fill: COLOR.header, bold: true },
            );
          const newPageHeader = () => {
            bar(true);
            head();
          };

          // Keep the product title with its header and first rows
          ensure(80);
          bar();
          head();

          for (const loc of p.locations) {
            ensure(36, newPageHeader);
            drawRow(
              [
                { text: loc.name, bold: true },
                { text: '' },
                { text: 'Subtotal lokasi', bold: true },
                { text: fmt(loc.qty), align: 'right', bold: true },
                { text: fmt(loc.secQty), align: 'right', bold: true },
              ],
              dw,
              { fill: COLOR.subtotal },
            );
            for (const lot of loc.lots) {
              ensure(18, newPageHeader);
              drawRow(
                [
                  { text: '' },
                  { text: lot.expDate ?? '-' },
                  { text: lot.lot },
                  { text: fmt(lot.qty), align: 'right' },
                  { text: fmt(lot.secQty), align: 'right' },
                ],
                dw,
              );
            }
          }
          ensure(20, newPageHeader);
          drawRow(
            [
              { text: 'TOTAL PRODUK', bold: true },
              { text: '' },
              { text: '' },
              { text: fmt(p.qty), align: 'right', bold: true },
              { text: fmt(p.secQty), align: 'right', bold: true },
            ],
            dw,
            { fill: COLOR.total },
          );
          y += 12;
        });

        if (data.gudang) {
          ensure(16);
          doc
            .font('Helvetica')
            .fontSize(8)
            .fillColor(COLOR.muted)
            .text(`Catatan: ${data.gudang} = seluruh lokasi berawalan "${data.gudang}/".`, M + 4, y, { width: W - 8 });
        }
      }

      // ---- Footer on every page
      const range = doc.bufferedPageRange();
      const footerLeft = `${data.title} - ${data.warehouseName}`;
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        // Writing below the bottom margin would otherwise open a new page
        doc.page.margins.bottom = 0;
        const fy = doc.page.height - 38;
        doc.font('Helvetica').fontSize(7.5).fillColor(COLOR.muted);
        doc.text(footerLeft, M, fy, { width: W / 2, lineBreak: false });
        doc.text(`Halaman ${i - range.start + 1} dari ${range.count}`, M + W / 2, fy, {
          width: W / 2,
          align: 'right',
          lineBreak: false,
        });
      }
      doc.end();
    });
  }

  // -------------------------------------------------------------------------
  // Excel
  // -------------------------------------------------------------------------

  async generateXlsx(warehouseId: number, query: InventoryExportQueryInput) {
    const data = await this.buildReport(warehouseId, query);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Bulog WMS';
    workbook.created = new Date();

    const headerFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } };
    const subtotalFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBE9F6' } };
    const border: Partial<ExcelJS.Borders> = {
      top: { style: 'thin', color: { argb: 'FFB6C2D1' } },
      left: { style: 'thin', color: { argb: 'FFB6C2D1' } },
      bottom: { style: 'thin', color: { argb: 'FFB6C2D1' } },
      right: { style: 'thin', color: { argb: 'FFB6C2D1' } },
    };
    const NUM = '#,##0.##';
    const styleHeader = (row: ExcelJS.Row) => {
      row.eachCell((cell) => {
        cell.fill = headerFill;
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cell.border = border;
      });
      row.height = 20;
    };
    const styleBody = (row: ExcelJS.Row, numericCols: number[]) => {
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        cell.border = border;
        if (numericCols.includes(col)) cell.numFmt = NUM;
      });
    };

    // ---- Sheet Ringkasan
    const ws = workbook.addWorksheet('Ringkasan', { views: [{ showGridLines: false }] });
    ws.columns = [
      { width: 6 },
      { width: 16 },
      { width: 52 },
      { width: 14 },
      { width: 15 },
      { width: 14 },
      { width: 15 },
      { width: 15 },
      { width: 16 },
      { width: 10 },
    ];
    ws.mergeCells('A1:J1');
    ws.getCell('A1').value = data.title;
    ws.getCell('A1').font = { bold: true, size: 16 };
    ws.getCell('A1').alignment = { horizontal: 'center' };
    const info: Array<[string, string]> = [
      ['Warehouse', data.warehouseName],
      ['Gudang', data.gudang ?? 'Semua gudang'],
      ...(data.filterLabel ? ([['Filter', data.filterLabel]] as Array<[string, string]>) : []),
      ['Dicetak', data.printedAt],
      ['Total', this.totalSentence(data)],
    ];
    info.forEach(([label, value], i) => {
      const r = ws.getRow(3 + i);
      r.getCell(1).value = label;
      r.getCell(1).font = { bold: true };
      ws.mergeCells(3 + i, 2, 3 + i, 10);
      r.getCell(2).value = `: ${value}`;
    });
    let rowNo = 3 + info.length + 1;

    if (!data.gudang && data.gudangs.length > 1) {
      ws.getCell(rowNo, 1).value = 'Ringkasan per Gudang';
      ws.getCell(rowNo, 1).font = { bold: true, size: 12 };
      rowNo++;
      styleHeader(ws.getRow(rowNo));
      const gh = ws.getRow(rowNo);
      ['No', 'Gudang', '', 'Produk', 'Lokasi', 'Kg', 'L'].forEach((v, i) => (gh.getCell(i + 1).value = v));
      ws.mergeCells(rowNo, 2, rowNo, 3);
      styleHeader(gh);
      rowNo++;
      data.gudangs.forEach((g, i) => {
        const r = ws.getRow(rowNo);
        r.values = [i + 1, g.gudang, '', g.products, g.locations, g.secondary.Kg || null, g.secondary.L || null];
        ws.mergeCells(rowNo, 2, rowNo, 3);
        styleBody(r, [4, 5, 6, 7]);
        rowNo++;
      });
      rowNo++;
    }

    ws.getCell(rowNo, 1).value = 'Ringkasan per Produk';
    ws.getCell(rowNo, 1).font = { bold: true, size: 12 };
    rowNo++;
    const ph = ws.getRow(rowNo);
    ph.values = ['No', 'SKU', 'Produk', 'Komoditas', 'Qty', 'UOM', 'Dipesan', 'Tersedia', 'Kg / L', 'Satuan'];
    styleHeader(ph);
    const productHeaderRow = rowNo;
    rowNo++;
    data.products.forEach((p, i) => {
      const r = ws.getRow(rowNo);
      r.values = [i + 1, p.sku, p.name, p.category, p.qty, p.uom, p.reserved, p.available, p.secQty, p.secUnit ?? ''];
      styleBody(r, [5, 7, 8, 9]);
      r.getCell(3).alignment = { wrapText: true, vertical: 'top' };
      rowNo++;
    });
    const tr = ws.getRow(rowNo);
    tr.getCell(3).value = `TOTAL ${data.gudang ? data.gudang.toUpperCase() : 'GUDANG'}`;
    if (data.secondaryTotals.Kg) {
      tr.getCell(9).value = data.secondaryTotals.Kg;
      tr.getCell(10).value = 'Kg';
    }
    styleBody(tr, [9]);
    tr.eachCell({ includeEmpty: true }, (cell, col) => {
      if (col <= 10) {
        cell.fill = subtotalFill;
        cell.font = { bold: true };
      }
    });
    if (data.secondaryTotals.L) {
      rowNo++;
      const lr = ws.getRow(rowNo);
      lr.getCell(9).value = data.secondaryTotals.L;
      lr.getCell(10).value = 'L';
      styleBody(lr, [9]);
    }
    ws.views = [{ state: 'frozen', ySplit: productHeaderRow, showGridLines: false }];

    // ---- Sheet Detail (one row per lot, filterable)
    const wd = workbook.addWorksheet('Detail');
    wd.columns = [
      { header: 'No', key: 'no', width: 6 },
      { header: 'Gudang', key: 'gudang', width: 12 },
      { header: 'Lokasi', key: 'lokasi', width: 18 },
      { header: 'SKU', key: 'sku', width: 14 },
      { header: 'Produk', key: 'produk', width: 50 },
      { header: 'Komoditas', key: 'komoditas', width: 12 },
      { header: 'Exp. Date', key: 'exp', width: 12 },
      { header: 'Lot / Batch', key: 'lot', width: 28 },
      { header: 'Qty', key: 'qty', width: 13 },
      { header: 'UOM', key: 'uom', width: 13 },
      { header: 'Dipesan', key: 'reserved', width: 12 },
      { header: 'Tersedia', key: 'available', width: 13 },
      { header: 'Kg / L', key: 'sec', width: 14 },
      { header: 'Satuan', key: 'secUnit', width: 9 },
    ];
    styleHeader(wd.getRow(1));
    let no = 0;
    for (const p of data.products) {
      for (const loc of p.locations) {
        for (const lot of loc.lots) {
          no++;
          const r = wd.addRow({
            no,
            gudang: loc.gudang,
            lokasi: loc.name,
            sku: p.sku,
            produk: p.name,
            komoditas: p.category,
            exp: lot.expDate ? new Date(`${lot.expDate}T00:00:00Z`) : null,
            lot: lot.lot,
            qty: lot.qty,
            uom: p.uom,
            reserved: lot.reserved,
            available: lot.available,
            sec: lot.secQty,
            secUnit: p.secUnit ?? '',
          });
          styleBody(r, [9, 11, 12, 13]);
          r.getCell('exp').numFmt = 'dd/mm/yyyy';
        }
      }
    }
    wd.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, no + 1), column: 14 } };
    wd.views = [{ state: 'frozen', ySplit: 1 }];

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return { buffer, filename: `${this.fileBaseName(data)}.xlsx` };
  }
}
