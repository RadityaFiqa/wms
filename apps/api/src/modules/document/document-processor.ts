import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import * as crypto from 'crypto';
import type { TagihanAttachmentJobData } from '@/modules/document/document-generation.service';
import { expandCostColumns } from '@/modules/document/docx-cost-columns';
import { DocumentRenderService } from '@/modules/document/document-render.service';

@Processor('document-generation')
export class DocumentProcessor extends WorkerHost {
  private readonly logger = new Logger(DocumentProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
    private readonly renderService: DocumentRenderService,
  ) {
    super();
  }

  /**
   * BullMQ queue job worker process
   */
  async process(job: Job<any, any, string>): Promise<any> {
    const { id, templateId, placeholder, attachments, userId } = job.data;
    const tagihanAttachment: TagihanAttachmentJobData | undefined =
      job.data.tagihanAttachment;
    const costColumns: string[] | undefined = job.data.costColumns;
    this.logger.log(`Processing document generation job for ID: ${id}`);

    // Update status to PROCESSING (redundant but safe)
    await this.prisma.documentGenerated.update({
      where: { id },
      data: { status: 'PROCESSING', progress: 5, stage: 'PREPARING' },
    });

    try {
      // 1. Load Main Template
      const template = await this.prisma.documentTemplate.findUnique({
        where: { id: templateId },
      });
      if (!template) {
        throw new Error(`Template with ID ${templateId} not found.`);
      }

      // Download Main Template DOCX
      this.logger.log(
        `Downloading template DOCX from MinIO: ${template.objectKey}`,
      );
      const mainTemplateBuffer = await this.storageService.getFileBuffer(
        template.objectKey,
      );

      // Compile Main Template
      this.logger.log('Compiling main template DOCX...');
      await this.setProgress(id, 20, 'RENDERING');
      const mainDocxBuffer = this.renderService.compileDocx(
        costColumns?.length ? expandCostColumns(mainTemplateBuffer, costColumns) : mainTemplateBuffer,
        placeholder,
      );

      // Convert Main DOCX to PDF
      this.logger.log('Converting main DOCX to PDF...');
      await this.setProgress(id, 40, 'CONVERTING');
      const mainPdfBuffer = await this.renderService.convertDocxToPdf(mainDocxBuffer);
      await this.setProgress(id, 60, 'MERGING');

      // 2. Process Document Assembly
      const assemblySchema = (template.assemblySchema as any[]) || [];
      const pdfBuffersToMerge: Buffer[] = [mainPdfBuffer];

      // We will separate sections into: before specific templates, after specific templates, and end of document
      const sectionTemplates = assemblySchema.filter(
        (item) => item.type === 'TEMPLATE',
      );
      const pdfAttachments = assemblySchema.filter(
        (item) => item.type === 'PDF',
      );
      let userUploadIndex = 0;

      const evaluateCondition = (conditionStr?: string | null) =>
        this.renderService.evaluateCondition(conditionStr, placeholder);

      // Generate section PDFs and merge them
      for (const section of sectionTemplates) {
        if (!evaluateCondition(section.condition)) {
          this.logger.log(
            `Skipping section template "${section.templateCode}" due to unsatisfied condition.`,
          );
          continue;
        }

        // Find the section template
        const secTemplate = await this.prisma.documentTemplate.findFirst({
          where: { code: section.templateCode, deletedAt: null },
        });
        if (!secTemplate) {
          this.logger.warn(
            `Section template with code "${section.templateCode}" not found.`,
          );
          continue;
        }

        // Check if there are attachments placed before this section
        const beforeSectionAttachments = pdfAttachments.filter(
          (att) =>
            att.position === 'BEFORE_SECTION' &&
            att.templateCode === section.templateCode,
        );
        for (const att of beforeSectionAttachments) {
          let key = att.source || att.objectKey;
          if (key === 'USER_UPLOAD') {
            key = attachments[userUploadIndex]?.objectKey;
            userUploadIndex++;
          }
          if (key) {
            this.logger.log(
              `Downloading assembly attachment (before section): ${key}`,
            );
            const attBuffer = await this.storageService.getFileBuffer(key);
            pdfBuffersToMerge.push(attBuffer);
          }
        }

        // Process section template
        const secBuffer = await this.storageService.getFileBuffer(
          secTemplate.objectKey,
        );
        const compiledSecDocx = this.renderService.compileDocx(secBuffer, placeholder);
        const compiledSecPdf = await this.renderService.convertDocxToPdf(compiledSecDocx);
        pdfBuffersToMerge.push(compiledSecPdf);

        // Check if there are attachments placed after this section
        const afterSectionAttachments = pdfAttachments.filter(
          (att) =>
            att.position === 'AFTER_SECTION' &&
            att.templateCode === section.templateCode,
        );
        for (const att of afterSectionAttachments) {
          let key = att.source || att.objectKey;
          if (key === 'USER_UPLOAD') {
            key = attachments[userUploadIndex]?.objectKey;
            userUploadIndex++;
          }
          if (key) {
            this.logger.log(
              `Downloading assembly attachment (after section): ${key}`,
            );
            const attBuffer = await this.storageService.getFileBuffer(key);
            pdfBuffersToMerge.push(attBuffer);
          }
        }
      }

      // Process global AFTER_DOCUMENT / LAST_PAGE PDF attachments in assembly
      const afterDocAttachments = pdfAttachments.filter(
        (att) =>
          att.position === 'AFTER_DOCUMENT' ||
          att.position === 'LAST_PAGE' ||
          !att.position,
      );
      for (const att of afterDocAttachments) {
        let key = att.source || att.objectKey;
        if (key === 'USER_UPLOAD') {
          key = attachments[userUploadIndex]?.objectKey;
          userUploadIndex++;
        }
        if (key) {
          this.logger.log(
            `Downloading assembly attachment (end of document): ${key}`,
          );
          const attBuffer = await this.storageService.getFileBuffer(key);
          pdfBuffersToMerge.push(attBuffer);
        }
      }

      // Process user uploaded attachments or explicit job attachments (only those that were not consumed by USER_UPLOAD slots in assembly)
      const remainingAttachments = attachments.slice(userUploadIndex);
      for (const att of remainingAttachments) {
        if (att.objectKey) {
          this.logger.log(`Downloading job attachment: ${att.objectKey}`);
          const attBuffer = await this.storageService.getFileBuffer(
            att.objectKey,
          );
          pdfBuffersToMerge.push(attBuffer);
        }
      }

      // 3. Merge all into Final PDF
      this.logger.log('Merging all section and attachment PDFs...');
      const finalPdfBuffer = await this.renderService.mergePdfBuffers(pdfBuffersToMerge);

      // 4. Upload Files to MinIO
      await this.setProgress(id, 80, 'SAVING');
      const docxPath = `generated/${new Date().getFullYear()}/${String(new Date().getMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}.docx`;
      const pdfPath = `generated/${new Date().getFullYear()}/${String(new Date().getMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}.pdf`;

      this.logger.log(`Uploading compiled DOCX to MinIO: ${docxPath}`);
      await this.storageService.uploadBuffer(
        mainDocxBuffer,
        docxPath,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );

      this.logger.log(`Uploading final merged PDF to MinIO: ${pdfPath}`);
      await this.storageService.uploadBuffer(
        finalPdfBuffer,
        pdfPath,
        'application/pdf',
      );

      // Compute Hash of final PDF
      const hash = crypto
        .createHash('sha256')
        .update(finalPdfBuffer)
        .digest('hex');

      // 5. Store separate Tagihan Supporting File copies when requested
      const supportingFiles = tagihanAttachment
        ? await this.uploadTagihanCopies(tagihanAttachment, {
            docx: mainDocxBuffer,
            pdf: finalPdfBuffer,
          })
        : [];

      // 6. Update Database Record (and attach supporting files atomically)
      await this.prisma.$transaction(async (tx) => {
        await tx.documentGenerated.update({
          where: { id },
          data: {
            docxObjectKey: docxPath,
            pdfObjectKey: pdfPath,
            fileHash: hash,
            status: 'GENERATED',
            progress: 100,
            stage: 'COMPLETED',
          },
        });
        if (tagihanAttachment && supportingFiles.length > 0) {
          await tx.tagihanFile.createMany({
            data: supportingFiles.map((f) => ({
              tagihanId: tagihanAttachment.tagihanId,
              filePath: f.filePath,
              fileName: f.fileName,
              fileSize: f.fileSize,
              mimeType: f.mimeType,
              fileType: tagihanAttachment.fileType,
              generatedAt: new Date(),
              jobId: String(job.id ?? ''),
              uploadedById: userId,
              documentGeneratedId: id,
            })),
          });
        }
      });

      this.logger.log(
        `Document generation job completed successfully for ID: ${id}`,
      );
    } catch (error: any) {
      this.logger.error(
        `Document generation job failed for ID: ${id}: ${error.message}`,
        error.stack,
      );

      // Update status to FAILED
      await this.prisma.documentGenerated.update({
        where: { id },
        data: {
          status: 'FAILED',
          stage: 'FAILED',
          errorMessage: error.message || 'Internal processing error',
        },
      });

      throw error;
    }
  }

  /**
   * Best-effort progress heartbeat; never fails the job.
   */
  private async setProgress(id: number, progress: number, stage: string) {
    try {
      await this.prisma.documentGenerated.update({
        where: { id },
        data: { progress, stage },
      });
    } catch (e: any) {
      this.logger.warn(`Failed to update progress for ID ${id}: ${e.message}`);
    }
  }

  /**
   * Upload Supporting File copies under the Tagihan folder. Copies (not shared
   * keys) because deleting a TagihanFile removes its object from storage.
   */
  private async uploadTagihanCopies(
    target: TagihanAttachmentJobData,
    buffers: { docx: Buffer; pdf: Buffer },
  ) {
    const safeName = target.fileBaseName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const files = [
      {
        buffer: buffers.pdf,
        fileName: `${safeName}.pdf`,
        mimeType: 'application/pdf',
      },
      {
        buffer: buffers.docx,
        fileName: `${safeName}.docx`,
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
    ];

    const uploaded: Array<{
      filePath: string;
      fileName: string;
      fileSize: number;
      mimeType: string;
    }> = [];
    for (const f of files) {
      const filePath = `tagihan/${target.tagihanUuid}/generated/${crypto.randomUUID()}-${f.fileName}`;
      await this.storageService.uploadBuffer(f.buffer, filePath, f.mimeType);
      uploaded.push({
        filePath,
        fileName: f.fileName,
        fileSize: f.buffer.length,
        mimeType: f.mimeType,
      });
    }
    return uploaded;
  }
}
