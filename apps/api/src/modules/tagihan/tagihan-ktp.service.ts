import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { PDFDocument } from 'pdf-lib';
import type { TagihanKtpState } from '@bulog-wms/schema';
import { PrismaService } from '@/core/prisma/prisma.service';
import { StorageService } from '@/modules/storage/storage.service';
import { replaceTagihanPdf } from '@/modules/tagihan/tagihan-file.utils';
import { A4, drawUpright, embedUpright } from '@/modules/tagihan/tagihan-merge.utils';

export const KTP_FILE_TYPE = 'KTP_BURUH';

// ID-1 card size (85.6 x 53.98 mm) in points
const CARD = { width: 242.65, height: 153.01 };
const COLUMNS = 2;
const ROWS = 5;
const GAP = { x: 24, y: 8 };
const MARGIN = {
  x: (A4.width - COLUMNS * CARD.width - (COLUMNS - 1) * GAP.x) / 2,
  y: (A4.height - ROWS * CARD.height - (ROWS - 1) * GAP.y) / 2,
};

interface Worker {
  name: string;
  photoKey: string | null;
}

/** The PDF library cannot embed WebP */
const isUsable = (key: string | null): key is string => !!key && !/\.webp$/i.test(key);

/** ID cards of the workers on the Tanda Terima, in the same order */
@Injectable()
export class TagihanKtpService {
  private readonly logger = new Logger(TagihanKtpService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
  ) {}

  async getState(warehouseId: number, tagihanUuid: string): Promise<TagihanKtpState> {
    const tagihan = await this.findTagihan(warehouseId, tagihanUuid);
    const workers = await this.findWorkers(warehouseId, tagihan.id);
    const file = tagihan.files[0];
    return {
      hasTandaTerima: !!workers,
      photoCount: workers?.filter((w) => isUsable(w.photoKey)).length ?? 0,
      withoutPhoto: workers?.filter((w) => !w.photoKey).map((w) => w.name) ?? [],
      unsupportedPhoto:
        workers?.filter((w) => w.photoKey && !isUsable(w.photoKey)).map((w) => w.name) ?? [],
      file: file
        ? {
            uuid: file.uuid,
            fileName: file.fileName,
            generatedAt: (file.generatedAt ?? file.uploadedAt).toISOString(),
            downloadUrl: await this.storageService.getFilePrivateUrl(file.filePath, 3600),
            isOutdated: !!workers && file.fingerprint !== this.fingerprint(workers),
          }
        : null,
    };
  }

  async generate(warehouseId: number, tagihanUuid: string, userId: number) {
    const tagihan = await this.findTagihan(warehouseId, tagihanUuid);
    const workers = await this.findWorkers(warehouseId, tagihan.id);
    if (!workers) {
      throw new BadRequestException(
        'Buat Tanda Terima terlebih dahulu; susunan KTP mengikuti daftar buruhnya.',
      );
    }
    const cards = workers.filter((w) => isUsable(w.photoKey));
    if (cards.length === 0) {
      throw new BadRequestException(
        'Belum ada foto KTP (JPG/PNG) untuk buruh di Tanda Terima. Unggah di Buruh Management.',
      );
    }

    return replaceTagihanPdf(
      { prisma: this.prisma, storageService: this.storageService, logger: this.logger },
      {
        tagihan,
        fileType: KTP_FILE_TYPE,
        folder: 'ktp',
        namePrefix: 'KTP_Buruh',
        buffer: await this.buildPdf(cards),
        userId,
        fingerprint: this.fingerprint(workers),
      },
    );
  }

  /** Left to right, then down; ten cards at real size per A4 page */
  private async buildPdf(cards: Worker[]): Promise<Buffer> {
    const pdf = await PDFDocument.create();
    for (const [i, card] of cards.entries()) {
      const slot = i % (COLUMNS * ROWS);
      const page =
        slot === 0 ? pdf.addPage([A4.width, A4.height]) : pdf.getPage(pdf.getPageCount() - 1);
      let image: Awaited<ReturnType<typeof embedUpright>>;
      try {
        image = await embedUpright(pdf, await this.storageService.getFileBuffer(card.photoKey!));
      } catch (err: any) {
        this.logger.error(`Cannot use KTP photo ${card.photoKey}: ${err.message}`);
        throw new BadRequestException(
          `Foto KTP ${card.name} tidak dapat dibaca. Unggah ulang dalam format JPG atau PNG.`,
        );
      }
      drawUpright(page, image, {
        x: MARGIN.x + (slot % COLUMNS) * (CARD.width + GAP.x),
        y:
          A4.height -
          MARGIN.y -
          CARD.height -
          Math.floor(slot / COLUMNS) * (CARD.height + GAP.y),
        ...CARD,
      });
    }
    return Buffer.from(await pdf.save());
  }

  /** Workers of the newest finished Tanda Terima; null when there is none */
  private async findWorkers(warehouseId: number, tagihanId: number): Promise<Worker[] | null> {
    const receipt = await this.prisma.documentGenerated.findFirst({
      where: { tagihanId, tagihanPurpose: 'TANDA_TERIMA', status: 'GENERATED', deletedAt: null },
      orderBy: { generatedAt: 'desc' },
      select: { inputSnapshot: true },
    });
    const recipients = (
      receipt?.inputSnapshot as { recipients?: Array<{ buruhUuid: string; name?: string }> } | null
    )?.recipients;
    if (!recipients?.length) return null;

    // Deleted workers keep their photo, so an old receipt stays complete
    const buruhs = await this.prisma.buruh.findMany({
      where: { warehouseId, uuid: { in: recipients.map((r) => r.buruhUuid) } },
      select: { uuid: true, name: true, ktpPhotoKey: true },
    });
    const byUuid = new Map(buruhs.map((b) => [b.uuid, b]));
    return recipients.map((r) => {
      const buruh = byUuid.get(r.buruhUuid);
      return { name: r.name ?? buruh?.name ?? 'Buruh', photoKey: buruh?.ktpPhotoKey ?? null };
    });
  }

  /** Changes when the workers, their order or their photos change */
  private fingerprint(workers: Worker[]): string {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(workers.map((w) => w.photoKey).filter(isUsable)))
      .digest('hex');
  }

  private async findTagihan(warehouseId: number, uuid: string) {
    const tagihan = await this.prisma.tagihan.findFirst({
      where: { uuid, warehouseId },
      include: { files: { where: { fileType: KTP_FILE_TYPE }, orderBy: { id: 'desc' }, take: 1 } },
    });
    if (!tagihan) throw new NotFoundException('Data Tagihan tidak ditemukan.');
    return tagihan;
  }
}
