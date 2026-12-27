import { PDFDocument, degrees, type PDFImage, type PDFPage } from 'pdf-lib';
import type { TagihanMergeOrder } from '@bulog-wms/schema';

export const A4 = { width: 595.28, height: 841.89 };
const IMAGE_MARGIN = 36;

/**
 * Saved order first. Items that did not exist when it was saved go right after
 * the item they follow by default, and are included.
 */
export function applyMergeOrder<T extends { key: string }>(
  defaults: T[],
  saved: TagihanMergeOrder,
): Array<T & { included: boolean }> {
  const byKey = new Map(defaults.map((d) => [d.key, d]));
  const result = saved
    .filter((s) => byKey.has(s.key))
    .map((s) => ({ ...byKey.get(s.key)!, included: s.included }));

  defaults.forEach((item, i) => {
    if (result.some((r) => r.key === item.key)) return;
    const previous = i > 0 ? result.findIndex((r) => r.key === defaults[i - 1].key) : -1;
    result.splice(previous + 1, 0, { ...item, included: true });
  });
  return result;
}

/** Clockwise degrees a JPEG must be turned to display upright (EXIF tag 0x0112) */
export function jpegRotation(buffer: Buffer): 0 | 90 | 180 | 270 {
  let offset = 2;
  while (offset + 4 <= buffer.length && buffer[offset] === 0xff) {
    const marker = buffer[offset + 1];
    const size = buffer.readUInt16BE(offset + 2);
    if (marker === 0xe1 && buffer.toString('latin1', offset + 4, offset + 8) === 'Exif') {
      const tiff = offset + 10;
      const end = Math.min(offset + 2 + size, buffer.length);
      if (tiff + 8 > end) return 0;
      const little = buffer.toString('latin1', tiff, tiff + 2) === 'II';
      const u16 = (at: number) => (little ? buffer.readUInt16LE(at) : buffer.readUInt16BE(at));
      const u32 = (at: number) => (little ? buffer.readUInt32LE(at) : buffer.readUInt32BE(at));
      const ifd = tiff + u32(tiff + 4);
      if (ifd + 2 > end) return 0;
      for (let i = 0; i < u16(ifd); i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > end) return 0;
        if (u16(entry) === 0x0112) {
          const rotations: Record<number, 90 | 180 | 270> = { 3: 180, 6: 90, 8: 270 };
          return rotations[u16(entry + 8)] ?? 0;
        }
      }
      return 0;
    }
    if (marker === 0xda) return 0;
    offset += 2 + size;
  }
  return 0;
}

interface UprightImage {
  image: PDFImage;
  rotation: 0 | 90 | 180 | 270;
  /** Size as displayed, after rotation */
  width: number;
  height: number;
}

/** Embed a JPG or PNG, detected by content because file names can be wrong */
export async function embedUpright(pdf: PDFDocument, buffer: Buffer): Promise<UprightImage> {
  const isPng = buffer.readUInt32BE(0) === 0x89504e47;
  const image = isPng ? await pdf.embedPng(buffer) : await pdf.embedJpg(buffer);
  const rotation = isPng ? 0 : jpegRotation(buffer);
  const turned = rotation === 90 || rotation === 270;
  return {
    image,
    rotation,
    width: turned ? image.height : image.width,
    height: turned ? image.width : image.height,
  };
}

/** Draw the image upright, centered and as large as fits in the box */
export function drawUpright(
  page: PDFPage,
  { image, rotation, width, height }: UprightImage,
  box: { x: number; y: number; width: number; height: number },
  maxScale = Infinity,
) {
  const scale = Math.min(box.width / width, box.height / height, maxScale);
  const drawn = { width: image.width * scale, height: image.height * scale };
  const x = box.x + (box.width - width * scale) / 2;
  const y = box.y + (box.height - height * scale) / 2;
  // pdf-lib turns counter-clockwise around the image's own bottom-left corner
  const origin = {
    0: { x, y },
    90: { x, y: y + drawn.width },
    180: { x: x + drawn.width, y: y + drawn.height },
    270: { x: x + drawn.height, y },
  }[rotation];
  page.drawImage(image, { ...origin, ...drawn, rotate: degrees(-rotation) });
}

/** Image centered on an A4 page, turned upright and scaled down to fit */
export async function imageToPdf(buffer: Buffer): Promise<PDFDocument> {
  const pdf = await PDFDocument.create();
  const upright = await embedUpright(pdf, buffer);
  const page = pdf.addPage(
    upright.width > upright.height ? [A4.height, A4.width] : [A4.width, A4.height],
  );
  const { width, height } = page.getSize();
  drawUpright(
    page,
    upright,
    {
      x: IMAGE_MARGIN,
      y: IMAGE_MARGIN,
      width: width - 2 * IMAGE_MARGIN,
      height: height - 2 * IMAGE_MARGIN,
    },
    1,
  );
  return pdf;
}
