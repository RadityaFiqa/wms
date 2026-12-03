import * as ExcelJS from 'exceljs';
import type {
  BanpangDocument,
  BanpangRealizationResponse,
  BanpangRow,
  BanpangSummary,
} from '@bulog-wms/schema';
import { BanpangRealizationExportService } from '@/modules/reports/banpang-realization-export.service';

const product = (qty: number) => ({
  productUuid: 'p-1',
  sku: 'B001',
  name: '[B001] Beras Medium',
  uom: 'Pack 10 KG',
  qty,
  kg: qty * 10,
});

const doc = (
  documentNumber: string,
  state: string,
  qty: number,
): BanpangDocument => ({
  documentUuid: `uuid-${documentNumber}`,
  documentNumber,
  state,
  date: '2026-11-02T16:30:00.000Z', // 3 Nov in Asia/Makassar
  kg: qty * 10,
  products: [product(qty)],
});

const summary = (documents: BanpangDocument[]): BanpangSummary => {
  const pending = documents.filter((d) => d.state !== 'done');
  return {
    documentCount: documents.length,
    kg: documents.reduce((n, d) => n + d.kg, 0),
    pendingDocumentCount: pending.length,
    pendingKg: pending.reduce((n, d) => n + d.kg, 0),
    products: [product(documents.reduce((n, d) => n + d.products[0].qty, 0))],
    firstDate: documents[0].date,
    lastDate: documents[documents.length - 1].date,
  };
};

const row = (
  destination: string,
  soNumber: string,
  documents: BanpangDocument[],
): BanpangRow => ({
  destination,
  soNumber,
  summary: summary(documents),
  documents,
});

const rowA = row('Banjarbaru', 'SO/001', [
  doc('OUT/001', 'done', 100),
  doc('OUT/002', 'assigned', 50),
]);
const rowB = row('Martapura', 'SO/002', [doc('OUT/003', 'done', 20)]);

const groupSummary = (rows: BanpangRow[]) => ({
  ...summary(rows.flatMap((r) => r.documents)),
  rowCount: rows.length,
  salesOrderCount: rows.length,
  destinationCount: rows.length,
  sharePct: 0,
});

const response: BanpangRealizationResponse = {
  totals: {
    ...summary([...rowA.documents, ...rowB.documents]),
    salesOrderCount: 2,
    destinationCount: 2,
  },
  groups: [
    {
      folder: { uuid: 'f-1', name: 'Tahap 1' },
      summary: groupSummary([rowA]),
      rows: [rowA],
    },
    { folder: null, summary: groupSummary([rowB]), rows: [rowB] },
  ],
};

const readSheet = async (buffer: Buffer, name: string) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as any);
  const sheet = workbook.getWorksheet(name)!;
  const rows: unknown[][] = [];
  sheet.eachRow((r) => rows.push((r.values as unknown[]).slice(1)));
  return rows;
};

describe('BanpangRealizationExportService', () => {
  let service: BanpangRealizationExportService;
  const getRealization = jest.fn();

  beforeEach(() => {
    getRealization.mockResolvedValue(response);
    service = new BanpangRealizationExportService(
      {
        warehouse: {
          findUnique: jest.fn().mockResolvedValue({ name: 'GD A' }),
        },
      } as any,
      { getTimezone: () => 'Asia/Makassar' } as any,
      { getRealization } as any,
    );
  });

  it('writes one row per kecamatan + SO with a total', async () => {
    const file = await service.generateXlsx(1, {
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    });
    expect(file.filename).toBe(
      'banpang-realization-2026-11-01_2026-11-30.xlsx',
    );

    const rows = await readSheet(file.buffer, 'Ringkasan');
    const header = rows.findIndex((r) => r[0] === 'No');
    const body = rows.slice(header + 1);
    expect(body).toHaveLength(3);
    expect(body[0].slice(1, 6)).toEqual([
      'Tahap 1',
      'Banjarbaru',
      'SO/001',
      2,
      1,
    ]);
    expect((body[0][6] as Date).toISOString()).toBe('2026-11-03T00:00:00.000Z');
    expect(body[1][1]).toBe('Belum dikelompokkan');
    expect(body[2][1]).toBe('TOTAL');
    expect(body[2][9]).toBe(1700);
  });

  it('lists every document product and follows the search', async () => {
    const file = await service.generateXlsx(1, {
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      search: 'out/003',
    });

    const rows = await readSheet(file.buffer, 'Detail Dokumen');
    const header = rows.findIndex((r) => r[0] === 'No');
    const body = rows.slice(header + 1);
    expect(body).toHaveLength(2);
    expect(body[0].slice(2, 6)).toEqual([
      'Martapura',
      'SO/002',
      'OUT/003',
      'Selesai',
    ]);
    expect(body[0][8]).toBe('BERAS MEDIUM');
    expect(body[1][11]).toBe(200);
  });
});
