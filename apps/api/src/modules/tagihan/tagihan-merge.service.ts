import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import type { Prisma } from '@prisma/client';
import {
  TAGIHAN_PURPOSE_LABELS,
  TagihanMergeOrderSchema,
  isReprocessTagihanType,
  type MergeTagihanDocumentsInput,
  type TagihanMergeState,
} from '@bulog-wms/schema';
import { PrismaService } from '@/core/prisma/prisma.service';
import { StorageService } from '@/modules/storage/storage.service';
import { receivingDocuments } from '@/modules/tagihan/reprocess-document.builder';
import { applyMergeOrder, imageToPdf } from '@/modules/tagihan/tagihan-merge.utils';
import { replaceTagihanPdf } from '@/modules/tagihan/tagihan-file.utils';
import { KTP_FILE_TYPE } from '@/modules/tagihan/tagihan-ktp.service';
import type { OdooReportPart } from '@/modules/tagihan/tagihan-report.service';

const MERGED_FILE_TYPE = 'MERGED_PDF';
const MERGEABLE_IMAGES = ['image/jpeg', 'image/jpg', 'image/png'];

/** Part of a stored file that becomes one movable entry of the merged PDF */
interface MergeSource {
  key: string;
  title: string;
  detail: string | null;
  createdAt: Date;
  filePath: string;
  mimeType: string;
  /** Page range inside the file; the whole file when absent */
  pages?: { start: number; count: number };
}

const TAGIHAN_INCLUDE = {
  files: { orderBy: { id: 'asc' } },
  excludedItems: { select: { documentReferenceItemId: true } },
  documentReferences: {
    orderBy: { id: 'asc' },
    include: {
      documentReference: {
        select: {
          id: true,
          uuid: true,
          documentNumber: true,
          pickingTypeCode: true,
          refFax: true,
          dateDone: true,
          scheduledDate: true,
          items: { select: { id: true, productName: true, uom: true, quantity: true } },
        },
      },
    },
  },
  generatedDocuments: {
    where: { deletedAt: null, status: 'GENERATED', tagihanPurpose: { not: null } },
    orderBy: { generatedAt: 'desc' },
  },
} satisfies Prisma.TagihanInclude;

type TagihanForMerge = Prisma.TagihanGetPayload<{ include: typeof TAGIHAN_INCLUDE }>;

/** Combines the documents, reports and attachments of a Tagihan into one PDF */
@Injectable()
export class TagihanMergeService {
  private readonly logger = new Logger(TagihanMergeService.name);
  /** Tagihan being merged by this process; merging is memory-heavy */
  private readonly running = new Set<number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
  ) {}

  async getState(warehouseId: number, tagihanUuid: string): Promise<TagihanMergeState> {
    const tagihan = await this.findTagihan(warehouseId, tagihanUuid);
    const { sources, missing, unsupported } = this.collectSources(tagihan);
    const items = applyMergeOrder(sources, this.savedOrder(tagihan));

    const merged = tagihan.files.filter((f) => f.fileType === MERGED_FILE_TYPE).pop();
    const mergedAt = merged ? (merged.generatedAt ?? merged.uploadedAt) : null;
    return {
      items: items.map(({ key, title, detail, included }) => ({ key, title, detail, included })),
      defaultOrder: sources.map((s) => s.key),
      missing,
      unsupported,
      merged:
        merged && mergedAt
          ? {
              uuid: merged.uuid,
              fileName: merged.fileName,
              generatedAt: mergedAt.toISOString(),
              downloadUrl: await this.storageService.getFilePrivateUrl(merged.filePath, 3600),
              isOutdated: items.some((i) => i.included && i.createdAt > mergedAt),
            }
          : null,
    };
  }

  /** Save the order, build the PDF and replace the previous result */
  async merge(
    warehouseId: number,
    tagihanUuid: string,
    body: MergeTagihanDocumentsInput,
    userId: number,
  ) {
    const tagihan = await this.findTagihan(warehouseId, tagihanUuid);
    const sources = new Map(this.collectSources(tagihan).sources.map((s) => [s.key, s]));
    const selected = body.items.filter((i) => i.included).map((i) => sources.get(i.key));
    if (
      selected.some((s) => !s) ||
      new Set(body.items.map((i) => i.key)).size !== body.items.length
    ) {
      throw new BadRequestException('Daftar dokumen sudah berubah. Buka ulang Gabungkan Dokumen.');
    }

    if (this.running.has(tagihan.id)) {
      throw new ConflictException('Dokumen tagihan ini sedang digabungkan. Tunggu hingga selesai.');
    }
    this.running.add(tagihan.id);
    try {
      const { buffer, pageCount } = await this.buildPdf(selected as MergeSource[]);
      return await this.store(tagihan, body, buffer, pageCount, userId);
    } finally {
      this.running.delete(tagihan.id);
    }
  }

  private async buildPdf(sources: MergeSource[]) {
    const output = await PDFDocument.create();
    // The parts of an Odoo report share one file
    const loaded = new Map<string, PDFDocument>();

    for (const source of sources) {
      try {
        let pdf = loaded.get(source.filePath);
        if (!pdf) {
          const file = await this.storageService.getFileBuffer(source.filePath);
          pdf = MERGEABLE_IMAGES.includes(source.mimeType)
            ? await imageToPdf(file)
            : await PDFDocument.load(file);
          loaded.set(source.filePath, pdf);
        }
        const all = pdf.getPageIndices();
        const indices = source.pages
          ? all.slice(source.pages.start, source.pages.start + source.pages.count)
          : all;
        if (indices.length === 0) throw new Error('tidak ada halaman');
        (await output.copyPages(pdf, indices)).forEach((page) => output.addPage(page));
      } catch (err: any) {
        this.logger.error(`Cannot merge ${source.key} (${source.filePath}): ${err.message}`);
        throw new BadRequestException(
          `"${source.title}" tidak dapat dibaca, mungkin rusak atau terkunci kata sandi. Lepas centangnya atau buat ulang dokumennya.`,
        );
      }
    }
    return { buffer: Buffer.from(await output.save()), pageCount: output.getPageCount() };
  }

  private async store(
    tagihan: TagihanForMerge,
    body: MergeTagihanDocumentsInput,
    buffer: Buffer,
    pageCount: number,
    userId: number,
  ) {
    const file = await replaceTagihanPdf(
      { prisma: this.prisma, storageService: this.storageService, logger: this.logger },
      {
        tagihan,
        fileType: MERGED_FILE_TYPE,
        folder: 'merged',
        namePrefix: 'Berkas_Tagihan',
        buffer,
        userId,
      },
      (tx) =>
        tx.tagihan.update({
          where: { id: tagihan.id },
          data: { mergeOrder: body.items as Prisma.InputJsonValue },
        }),
    );
    return { ...file, pageCount };
  }

  /**
   * Everything that can be merged, in the default order: Surat Permohonan, BA
   * Rampung, Odoo report with the Form Kualitas of each document, recap, Tanda
   * Terima, KTP, attachments.
   */
  private collectSources(tagihan: TagihanForMerge) {
    const sources: MergeSource[] = [];
    const missing: string[] = [];
    const isReprocess = isReprocessTagihanType(tagihan.type);

    const addGenerated = (
      purpose: keyof typeof TAGIHAN_PURPOSE_LABELS,
      document?: { id: number; uuid: string; documentNumber: string },
    ) => {
      const title = [TAGIHAN_PURPOSE_LABELS[purpose], document?.documentNumber].filter(Boolean).join(' ');
      // Newest first
      const doc = tagihan.generatedDocuments.find(
        (d) =>
          d.tagihanPurpose === purpose &&
          d.pdfObjectKey &&
          (!document || d.documentReferenceId === document.id),
      );
      if (!doc) {
        missing.push(title);
        return;
      }
      sources.push({
        key: document ? `form:${document.uuid}` : `doc:${purpose}`,
        title,
        detail: doc.documentNumber === document?.documentNumber ? null : `No. ${doc.documentNumber}`,
        createdAt: doc.generatedAt,
        filePath: doc.pdfObjectKey!,
        mimeType: 'application/pdf',
      });
    };

    addGenerated('SURAT_PERMOHONAN');
    if (isReprocess) {
      addGenerated('BERITA_ACARA_RAMPUNG');
      this.addReprocessDocuments(tagihan, sources, missing, addGenerated);
    } else {
      this.addReport(tagihan, 'ODOO_REPORT_PDF', 'Laporan Asli Odoo', sources, missing);
      if (tagihan.type === 'LOADING' || tagihan.type === 'UNLOADING') {
        this.addReport(tagihan, 'COMMODITY_RECAP_PDF', 'Rekapitulasi PDF', sources, missing);
      }
    }
    addGenerated('TANDA_TERIMA');
    this.addReport(tagihan, KTP_FILE_TYPE, 'KTP Buruh', sources, missing);

    const unsupported: string[] = [];
    for (const file of tagihan.files) {
      if (file.fileType && file.fileType !== 'MANUAL') continue;
      const mimeType = file.mimeType.toLowerCase();
      if (mimeType !== 'application/pdf' && !MERGEABLE_IMAGES.includes(mimeType)) {
        unsupported.push(file.fileName);
        continue;
      }
      sources.push({
        key: `file:${file.uuid}`,
        title: file.fileName,
        detail: 'Lampiran',
        createdAt: file.uploadedAt,
        filePath: file.filePath,
        mimeType,
      });
    }
    return { sources, missing, unsupported };
  }

  /** Outgoing reports first, then every receiving report followed by its Form Kualitas */
  private addReprocessDocuments(
    tagihan: TagihanForMerge,
    sources: MergeSource[],
    missing: string[],
    addGenerated: (purpose: 'FORM_KUALITAS', document: { id: number; uuid: string; documentNumber: string }) => void,
  ) {
    const excluded = new Set(tagihan.excludedItems.map((e) => e.documentReferenceItemId));
    const documents = tagihan.documentReferences.map(({ documentReference: d }) => ({
      ...d,
      items: d.items.filter((i) => !excluded.has(i.id)),
    }));
    const needsForm = new Set(receivingDocuments(documents).map((d) => d.id));

    const report = tagihan.files.filter((f) => f.fileType === 'ODOO_REPORT_PDF').pop();
    const ranges = new Map<number, { start: number; count: number }>();
    let start = 0;
    for (const part of (report?.parts as unknown as OdooReportPart[] | null) ?? []) {
      ranges.set(part.documentReferenceId, { start, count: part.pageCount });
      start += part.pageCount;
    }
    // A report without page ranges can only be merged as a whole
    if (ranges.size === 0) {
      this.addReport(tagihan, 'ODOO_REPORT_PDF', 'Laporan Asli Odoo', sources, missing);
    }

    const ordered = [
      ...documents.filter((d) => d.pickingTypeCode !== 'incoming'),
      ...documents.filter((d) => d.pickingTypeCode === 'incoming'),
    ];
    for (const document of ordered) {
      const pages = ranges.get(document.id);
      const title = `Laporan Odoo ${document.documentNumber}`;
      if (report && pages) {
        sources.push({
          key: `odoo:${document.uuid}`,
          title,
          detail: document.pickingTypeCode === 'incoming' ? 'Penerimaan' : 'Pengeluaran',
          createdAt: report.generatedAt ?? report.uploadedAt,
          filePath: report.filePath,
          mimeType: report.mimeType,
          pages,
        });
      } else if (ranges.size > 0) {
        missing.push(title);
      }
      if (needsForm.has(document.id)) addGenerated('FORM_KUALITAS', document);
    }
  }

  private addReport(
    tagihan: TagihanForMerge,
    fileType: string,
    title: string,
    sources: MergeSource[],
    missing: string[],
  ) {
    const file = tagihan.files.filter((f) => f.fileType === fileType).pop();
    if (!file) {
      missing.push(title);
      return;
    }
    sources.push({
      key: `report:${fileType}`,
      title,
      detail: null,
      createdAt: file.generatedAt ?? file.uploadedAt,
      filePath: file.filePath,
      mimeType: file.mimeType,
    });
  }

  private savedOrder(tagihan: TagihanForMerge) {
    const parsed = TagihanMergeOrderSchema.safeParse(tagihan.mergeOrder ?? []);
    return parsed.success ? parsed.data : [];
  }

  private async findTagihan(warehouseId: number, uuid: string): Promise<TagihanForMerge> {
    const tagihan = await this.prisma.tagihan.findFirst({
      where: { uuid, warehouseId },
      include: TAGIHAN_INCLUDE,
    });
    if (!tagihan) throw new NotFoundException('Data Tagihan tidak ditemukan.');
    return tagihan;
  }
}
