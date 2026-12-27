import * as fs from 'fs';
import * as path from 'path';
import PizZip = require('pizzip');
import { expandCostColumns } from '@/modules/document/docx-cost-columns';
import { DocumentRenderService } from '@/modules/document/document-render.service';

const TEMPLATE = fs.readFileSync(
  path.resolve(__dirname, '../../../../../development/templates/Tanda_Terima_Template.docx'),
);

function tables(docx: Buffer) {
  const xml = new PizZip(docx).file('word/document.xml')!.asText();
  return (xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) ?? []).map((t) => ({
    widths: Array.from(t.matchAll(/<w:gridCol w:w="(\d+)"/g), (m: RegExpMatchArray) => Number(m[1])),
    rows: (t.match(/<w:tr(?: [^>]*)?>[\s\S]*?<\/w:tr>/g) ?? []).map((r) =>
      (r.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? []).map((c) =>
        Array.from(c.matchAll(/<w:t(?: [^>]*)?>([^<]*)</g), (m: RegExpMatchArray) => m[1]).join(''),
      ),
    ),
  }));
}

describe('expandCostColumns', () => {
  it('repeats the cost column per component and renders the values', () => {
    const names = ['Unloading', 'Reproses & Sortir', 'Loading'];
    const docx = new DocumentRenderService({} as any, {} as any).compileDocx(
      expandCostColumns(TEMPLATE, names),
      {
        tonase: '50.000',
        total_upah: '4.990.000',
        tonase_1: '50.000',
        upah_per_kg_3: '20',
        total_upah_2: '3.000.000',
        buruh: [
          { no: 1, nama: 'AGUS', penyaluran_1: '10', penyaluran_2: '20', penyaluran_3: '30', diterima: '60', ganjil: true },
          { no: 2, nama: 'BUDI', penyaluran_1: '1', penyaluran_2: '2', penyaluran_3: '3', diterima: '6', ganjil: false },
        ],
        total_penyaluran_1: '11',
        total_penyaluran_2: '22',
        total_penyaluran_3: '33',
        total_diterima: '66',
      },
    );
    const [rates, workers] = tables(docx);

    expect(rates.rows[0]).toEqual(['', 'Unloading', 'Reproses &amp; Sortir', 'Loading', 'Total']);
    expect(rates.rows[1][1]).toBe('50.000');
    expect(rates.rows[2][3]).toBe('20');
    expect(rates.rows[3].slice(2)).toEqual(['Rp 3.000.000', 'Rp undefined', 'Rp 4.990.000']);
    expect(workers.rows[0]).toEqual([
      'No.', 'Nama Buruh', 'Unloading', 'Reproses &amp; Sortir', 'Loading', 'Jumlah Diterima', 'Tanda Terima',
    ]);
    expect(workers.rows).toHaveLength(4);
    expect(workers.rows[1].slice(0, 6)).toEqual(['1', 'AGUS', 'Rp 10', 'Rp 20', 'Rp 30', 'Rp 60']);
    expect(workers.rows[3].slice(1, 6)).toEqual(['Total', 'Rp 11', 'Rp 22', 'Rp 33', 'Rp 66']);
    // The page width is unchanged
    for (const t of [rates, workers]) {
      expect(t.widths).toHaveLength(t.rows[0].length);
      expect(t.widths.reduce((a, b) => a + b, 0)).toBe(10206);
    }
  });

  it('rejects a template without a {penyaluran} column', () => {
    const zip = new PizZip(TEMPLATE);
    zip.file(
      'word/document.xml',
      zip.file('word/document.xml')!.asText().replace('{penyaluran}', '{diterima}'),
    );
    expect(() => expandCostColumns(zip.generate({ type: 'nodebuffer' }), ['A'])).toThrow(/penyaluran/);
  });
});
