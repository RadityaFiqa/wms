import { BadRequestException } from '@nestjs/common';
import PizZip = require('pizzip');

const TABLE = /<w:tbl>(?:(?!<w:tbl>)[\s\S])*?<\/w:tbl>/g;
const ROW = /<w:tr(?: [^>]*)?>[\s\S]*?<\/w:tr>/g;
const CELL = /<w:tc>[\s\S]*?<\/w:tc>/g;
const TEXT = /(<w:t(?: [^>]*)?>)([^<]*)(<\/w:t>)/g;

/** Preferred width of a cost column in twips; fits a bold "Rp 36.000.000" at 9pt */
const COST_COLUMN_WIDTH = 1450;

/** Per-component tags; the clone for part 2 of {penyaluran} becomes {penyaluran_2} */
const SPLIT_TAGS = ['penyaluran', 'total_penyaluran', 'tonase', 'upah_per_kg', 'total_upah'];
const hasTag = (text: string, tag: string) => text.toLowerCase().includes(`{${tag}}`);

const cellText = (cell: string) => Array.from(cell.matchAll(TEXT), (m) => m[2]).join('');
const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Word may split a tag over several runs, so the text moves into the first one */
function setCellText(cell: string, text: string) {
  let first = true;
  return cell.replace(TEXT, (_m, open: string, _old: string, close: string) => {
    const value = first ? text : '';
    first = false;
    return `${open}${value}${close}`;
  });
}

const spanOf = (cell: string) => Number(/<w:gridSpan w:val="(\d+)"/.exec(cell)?.[1] ?? 1);

/** Tab stops move along, so the alternating signature lines stay on one line */
function resizeCell(cell: string, width: number) {
  const old = Number(/<w:tcW [^>]*w:w="(\d+)"/.exec(cell)?.[1] ?? 0);
  const resized = cell.replace(/<w:tcW [^>]*\/>/, `<w:tcW w:w="${width}" w:type="dxa"/>`);
  if (!old || width >= old) return resized;
  return resized.replace(
    /(<w:tab [^>]*w:pos=")(\d+)"/g,
    (_m, start: string, pos: string) => `${start}${Math.max(0, Number(pos) - (old - width))}"`,
  );
}

/** Make room for the new columns by narrowing the widest others; total width stays */
function distributeWidths(widths: number[], column: number, count: number) {
  const total = widths.reduce((a, b) => a + b, 0);
  const others = widths.filter((_, i) => i !== column);
  const cost = Math.max(
    Math.floor(widths[column] / count),
    Math.min(COST_COLUMN_WIDTH, Math.floor(total / (others.length + count))),
  );
  let missing = cost * count - widths[column];
  while (missing > 0) {
    const widest = others.indexOf(Math.max(...others));
    const step = Math.min(50, missing);
    others[widest] -= step;
    missing -= step;
  }
  return [...others.slice(0, column), ...Array(count).fill(cost), ...others.slice(column)];
}

function splitColumn(table: string, tag: string, names: string[]): string {
  const rows = table.match(ROW) ?? [];
  const locate = (cells: string[], match: (cell: string, start: number) => boolean) => {
    let start = 0;
    for (const [index, cell] of cells.entries()) {
      if (match(cell, start)) return { index, start };
      start += spanOf(cell);
    }
    return null;
  };

  let column = -1;
  for (const row of rows) {
    const found = locate(row.match(CELL) ?? [], (cell) => hasTag(cellText(cell), tag));
    if (found) {
      column = found.start;
      break;
    }
  }
  if (column < 0) return table;

  const grid = Array.from(table.matchAll(/<w:gridCol w:w="(\d+)"\s*\/>/g), (m) => Number(m[1]));
  const widths = grid.length > column ? distributeWidths(grid, column, names.length) : null;

  let rowIndex = -1;
  let result = table.replace(ROW, (row) => {
    rowIndex++;
    const cells = row.match(CELL) ?? [];
    const target = locate(cells, (cell, start) => column < start + spanOf(cell));
    if (!target) return row;

    const cell = cells[target.index];
    let replaced: string[];
    if (spanOf(cell) > 1) {
      const span = spanOf(cell) + names.length - 1;
      replaced = [cell.replace(/<w:gridSpan w:val="\d+"/, `<w:gridSpan w:val="${span}"`)];
    } else {
      const text = cellText(cell);
      replaced = names.map((name, i) => {
        if (rowIndex === 0 && !text.includes('{')) return setCellText(cell, escapeXml(name));
        return setCellText(
          cell,
          text.replace(/\{(\w+)\}/g, (all, key: string) =>
            SPLIT_TAGS.includes(key.toLowerCase()) ? `{${key.toLowerCase()}_${i + 1}}` : all,
          ),
        );
      });
    }
    cells.splice(target.index, 1, ...replaced);

    let at = 0;
    const sized = cells.map((c) => {
      const span = spanOf(c);
      const width = widths?.slice(at, at + span).reduce((a, b) => a + b, 0);
      at += span;
      return width ? resizeCell(c, width) : c;
    });
    let i = 0;
    const firstCell = row.indexOf('<w:tc>');
    const lastCell = row.lastIndexOf('</w:tc>') + '</w:tc>'.length;
    // Keep anything between cells (bookmarks) with the first part of the row
    const between = row.slice(firstCell, lastCell).replace(CELL, () => (i++, ''));
    return row.slice(0, firstCell) + between + sized.join('') + row.slice(lastCell);
  });

  if (widths) {
    const columns = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
    result = result.replace(/<w:tblGrid>[\s\S]*?<\/w:tblGrid>/, `<w:tblGrid>${columns}</w:tblGrid>`);
  }
  return result;
}

/**
 * Prepare a Tanda Terima template for a Tagihan with several cost components:
 * the {penyaluran} column of the worker table and the {upah_per_kg} column of
 * the rate table are repeated once per component, headed by its name.
 */
export function expandCostColumns(template: Buffer, names: string[]): Buffer {
  const zip = new PizZip(template);
  const file = 'word/document.xml';
  const xml = zip.file(file)?.asText() ?? '';

  let workerTableFound = false;
  const expanded = xml.replace(TABLE, (table) => {
    if (hasTag(cellText(table), 'penyaluran')) {
      workerTableFound = true;
      return splitColumn(table, 'penyaluran', names);
    }
    return splitColumn(table, 'upah_per_kg', names);
  });
  if (!workerTableFound) {
    throw new BadRequestException(
      'Template Tanda Terima harus memiliki kolom {penyaluran} pada tabel buruh agar biaya dapat dipecah per kolom.',
    );
  }
  zip.file(file, expanded);
  return zip.generate({ type: 'nodebuffer' });
}
