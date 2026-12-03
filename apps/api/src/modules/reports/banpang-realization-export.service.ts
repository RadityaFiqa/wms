import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import {
  filterBanpangGroups,
  type BanpangGroup,
  type BanpangProductQty,
  type BanpangRealizationExportQueryInput,
} from '@bulog-wms/schema';
import { PrismaService } from '@/core/prisma/prisma.service';
import { WarehouseContextService } from '@/core/warehouse-context/warehouse-context.service';
import { formatDateInTimezone } from '@/core/utils/date';
import { BanpangRealizationService } from '@/modules/reports/banpang-realization.service';
import type { ExportFile } from '@/modules/reports/reports-analytics-export.service';

type Cell = string | number | Date | null;

interface Column {
  header: string;
  width: number;
  numFmt?: string;
}

interface TableRow {
  values: Cell[];
  pending?: boolean;
}

const NO_FOLDER = 'Belum dikelompokkan';
const DONE_STATE = 'done';
const KG_FMT = '#,##0';
const QTY_FMT = '#,##0.###';
const DATE_FMT = 'dd/mm/yyyy';

const headerFill: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFE2E8F0' },
};
const pendingFill: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFEF3C7' },
};
const totalFill: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' },
};
const thinBorder: Partial<ExcelJS.Borders> = {
  top: { style: 'thin' },
  left: { style: 'thin' },
  bottom: { style: 'thin' },
  right: { style: 'thin' },
};

const integer = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 });

/** "[B0010053Z] Beras Medium" → "BERAS MEDIUM" */
const formatProductName = (name: string) =>
  name
    .replace(/^\s*\[[^\]]*\]\s*/, '')
    .trim()
    .toUpperCase();

/** "450 Pack 10 KG BERAS MEDIUM" per product, one per line */
const productLines = (products: BanpangProductQty[]) =>
  products
    .map(
      (p) => `${integer.format(p.qty)} ${p.uom} ${formatProductName(p.name)}`,
    )
    .join('\n');

const folderLabel = (group: BanpangGroup) => group.folder?.name ?? NO_FOLDER;

const round = (n: number) => Math.round(n * 1000) / 1000;

@Injectable()
export class BanpangRealizationExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warehouseContext: WarehouseContextService,
    private readonly realization: BanpangRealizationService,
  ) {}

  /**
   * Banpang realization as a workbook, with the same range and search as the page:
   * one row per kecamatan + SO, one row per document product, and totals per product.
   * Documents not done yet are highlighted (scheduled date, demand quantity).
   */
  async generateXlsx(
    warehouseId: number,
    query: BanpangRealizationExportQueryInput,
  ): Promise<ExportFile> {
    const timezone = this.warehouseContext.getTimezone();
    const [warehouse, data] = await Promise.all([
      this.prisma.warehouse.findUnique({
        where: { id: warehouseId },
        select: { name: true },
      }),
      this.realization.getRealization(warehouseId, query),
    ]);
    const search = query.search?.trim() ?? '';
    const groups = filterBanpangGroups(data.groups, search).filter(
      (g) => g.rows.length > 0,
    );

    /** Local calendar date as a timezone-free Excel date */
    const toDate = (iso: string | null) =>
      iso
        ? new Date(`${formatDateInTimezone(new Date(iso), timezone)}T00:00:00Z`)
        : null;

    const rows = groups.flatMap((g) =>
      g.rows.map((row) => ({ group: g, row })),
    );
    const documents = rows.flatMap(({ row }) => row.documents);
    const totalKg = round(documents.reduce((n, d) => n + d.kg, 0));
    const pendingDocuments = documents.filter((d) => d.state !== DONE_STATE);
    const pendingKg = round(pendingDocuments.reduce((n, d) => n + d.kg, 0));

    const printedAt = new Intl.DateTimeFormat('id-ID', {
      timeZone: timezone,
      dateStyle: 'long',
      timeStyle: 'short',
    }).format(new Date());
    const formatDay = (ymd: string) =>
      new Intl.DateTimeFormat('id-ID', {
        timeZone: 'UTC',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date(`${ymd}T00:00:00Z`));

    const titleLines = [
      'BANPANG REALIZATION',
      `Gudang: ${warehouse?.name || 'Gudang WMS'}`,
      `Periode: ${formatDay(query.startDate)} – ${formatDay(query.endDate)}`,
      `Dicetak: ${printedAt}`,
      ...(search ? [`Filter pencarian: "${search}"`] : []),
      `Total realisasi: ${integer.format(Math.round(totalKg))} Kg  |  ${new Set(rows.map((r) => r.row.soNumber)).size} SO  |  ${new Set(rows.map((r) => r.row.destination)).size} kecamatan  |  ${documents.length} dokumen` +
        (pendingDocuments.length
          ? ` (${pendingDocuments.length} belum selesai, ${integer.format(Math.round(pendingKg))} Kg)`
          : ''),
    ];

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Bulog WMS';
    workbook.created = new Date();

    const addSheet = (
      name: string,
      columns: Column[],
      tableRows: TableRow[],
      total?: Cell[],
    ) => {
      const sheet = workbook.addWorksheet(name, {
        pageSetup: { paperSize: 9, orientation: 'landscape', fitToWidth: 1 },
      });
      const lastCol = sheet.getColumn(columns.length).letter;
      titleLines.forEach((text, i) => {
        sheet.mergeCells(`A${i + 1}:${lastCol}${i + 1}`);
        const cell = sheet.getCell(`A${i + 1}`);
        cell.value = text;
        cell.font = { name: 'Calibri', size: i === 0 ? 12 : 10, bold: i === 0 };
      });
      const headerRowIndex = titleLines.length + 2;

      columns.forEach((c, i) => {
        sheet.getColumn(i + 1).width = c.width;
      });
      const header = sheet.getRow(headerRowIndex);
      columns.forEach((c, i) => {
        const cell = header.getCell(i + 1);
        cell.value = c.header;
        cell.font = { name: 'Calibri', size: 10, bold: true };
        cell.alignment = {
          vertical: 'middle',
          horizontal: 'center',
          wrapText: true,
        };
        cell.fill = headerFill;
        cell.border = thinBorder;
      });

      const writeRow = (
        rowIndex: number,
        values: Cell[],
        style: { fill?: ExcelJS.Fill; bold?: boolean },
      ) => {
        const row = sheet.getRow(rowIndex);
        values.forEach((value, i) => {
          const cell = row.getCell(i + 1);
          cell.value = value;
          cell.font = { name: 'Calibri', size: 9, bold: style.bold };
          cell.border = thinBorder;
          cell.alignment = { vertical: 'top', wrapText: true };
          if (columns[i].numFmt) cell.numFmt = columns[i].numFmt;
          if (style.fill) cell.fill = style.fill;
        });
      };

      tableRows.forEach(({ values, pending }, idx) =>
        writeRow(headerRowIndex + 1 + idx, values, {
          fill: pending ? pendingFill : undefined,
        }),
      );
      if (total && tableRows.length > 0) {
        writeRow(headerRowIndex + 1 + tableRows.length, total, {
          fill: totalFill,
          bold: true,
        });
      }

      sheet.views = [{ state: 'frozen', ySplit: headerRowIndex }];
      sheet.autoFilter = {
        from: { row: headerRowIndex, column: 1 },
        to: { row: headerRowIndex + tableRows.length, column: columns.length },
      };
    };

    // Ringkasan: one row per kecamatan + SO, as listed on the page
    addSheet(
      'Ringkasan',
      [
        { header: 'No', width: 6 },
        { header: 'Folder', width: 20 },
        { header: 'Kecamatan', width: 24 },
        { header: 'No. SO', width: 20 },
        { header: 'Dokumen', width: 10, numFmt: KG_FMT },
        { header: 'Belum Selesai', width: 10, numFmt: KG_FMT },
        { header: 'Tanggal Awal', width: 13, numFmt: DATE_FMT },
        { header: 'Tanggal Akhir', width: 13, numFmt: DATE_FMT },
        { header: 'Produk', width: 50 },
        { header: 'Total (Kg)', width: 14, numFmt: KG_FMT },
      ],
      rows.map(({ group, row }, i) => ({
        pending: row.summary.pendingDocumentCount > 0,
        values: [
          i + 1,
          folderLabel(group),
          row.destination,
          row.soNumber,
          row.summary.documentCount,
          row.summary.pendingDocumentCount,
          toDate(row.summary.firstDate),
          toDate(row.summary.lastDate),
          productLines(row.summary.products),
          round(row.summary.kg),
        ],
      })),
      [
        null,
        'TOTAL',
        null,
        null,
        documents.length,
        pendingDocuments.length,
        null,
        null,
        null,
        totalKg,
      ],
    );

    // Detail Dokumen: one row per product of each outgoing document
    const detailRows: TableRow[] = [];
    for (const { group, row } of rows) {
      for (const doc of row.documents) {
        const done = doc.state === DONE_STATE;
        for (const p of doc.products) {
          detailRows.push({
            pending: !done,
            values: [
              detailRows.length + 1,
              folderLabel(group),
              row.destination,
              row.soNumber,
              doc.documentNumber,
              done ? 'Selesai' : `Belum selesai (${doc.state})`,
              toDate(doc.date),
              p.sku,
              formatProductName(p.name),
              p.qty,
              p.uom,
              p.kg === null ? null : round(p.kg),
            ],
          });
        }
      }
    }
    addSheet(
      'Detail Dokumen',
      [
        { header: 'No', width: 6 },
        { header: 'Folder', width: 18 },
        { header: 'Kecamatan', width: 22 },
        { header: 'No. SO', width: 18 },
        { header: 'No. Dokumen', width: 22 },
        { header: 'Status', width: 18 },
        { header: 'Tanggal', width: 12, numFmt: DATE_FMT },
        { header: 'SKU', width: 14 },
        { header: 'Produk', width: 34 },
        { header: 'Qty', width: 12, numFmt: QTY_FMT },
        { header: 'Satuan', width: 14 },
        { header: 'Kg', width: 14, numFmt: KG_FMT },
      ],
      detailRows,
      [
        null,
        'TOTAL',
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        totalKg,
      ],
    );

    // Per Produk: totals per product and UoM over the exported rows
    const byProduct = new Map<
      string,
      BanpangProductQty & { pendingQty: number; documents: Set<string> }
    >();
    for (const doc of documents) {
      for (const p of doc.products) {
        const key = `${p.productUuid}::${p.uom}`;
        const entry = byProduct.get(key) ?? {
          ...p,
          qty: 0,
          kg: p.kg === null ? null : 0,
          pendingQty: 0,
          documents: new Set<string>(),
        };
        entry.qty += p.qty;
        if (entry.kg !== null && p.kg !== null) entry.kg += p.kg;
        if (doc.state !== DONE_STATE) entry.pendingQty += p.qty;
        entry.documents.add(doc.documentUuid);
        byProduct.set(key, entry);
      }
    }
    const products = Array.from(byProduct.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    addSheet(
      'Per Produk',
      [
        { header: 'No', width: 6 },
        { header: 'SKU', width: 14 },
        { header: 'Produk', width: 40 },
        { header: 'Satuan', width: 14 },
        { header: 'Dokumen', width: 10, numFmt: KG_FMT },
        { header: 'Qty', width: 14, numFmt: QTY_FMT },
        { header: 'Belum Selesai (Qty)', width: 14, numFmt: QTY_FMT },
        { header: 'Kg', width: 14, numFmt: KG_FMT },
      ],
      products.map((p, i) => ({
        values: [
          i + 1,
          p.sku,
          formatProductName(p.name),
          p.uom,
          p.documents.size,
          round(p.qty),
          round(p.pendingQty),
          p.kg === null ? null : round(p.kg),
        ],
      })),
      [null, 'TOTAL', null, null, documents.length, null, null, totalKg],
    );

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    return {
      buffer,
      filename: `banpang-realization-${query.startDate}_${query.endDate}.xlsx`,
    };
  }
}
