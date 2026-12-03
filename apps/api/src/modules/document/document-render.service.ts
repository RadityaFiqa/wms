import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import PizZip = require('pizzip');
import Docxtemplater = require('docxtemplater');
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as crypto from 'crypto';
import { PrismaService } from '@/core/prisma/prisma.service';
import { StorageService } from '@/modules/storage/storage.service';

const execAsync = promisify(exec);

// Live preview limits: LibreOffice is heavy, so cap parallel conversions and
// reuse results/templates while the user is typing.
const PREVIEW_MAX_CONCURRENT = 2;
const PREVIEW_MAX_WAITING = 6;
const PREVIEW_CACHE_SIZE = 30;
const TEMPLATE_CACHE_SIZE = 20;

interface AssemblyItem {
  type: 'TEMPLATE' | 'PDF';
  templateCode?: string | null;
  condition?: string | null;
}

/** Tiny insertion-ordered LRU */
class LruCache<V> {
  private readonly map = new Map<string, V>();
  constructor(private readonly max: number) {}

  get(key: string): V | undefined {
    const value = this.map.get(key);
    if (value !== undefined) {
      this.map.delete(key);
      this.map.set(key, value);
    }
    return value;
  }

  set(key: string, value: V) {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) {
      this.map.delete(this.map.keys().next().value as string);
    }
  }
}

/**
 * DOCX template rendering shared by the generation queue worker and the
 * synchronous live preview.
 */
@Injectable()
export class DocumentRenderService implements OnModuleInit {
  private readonly logger = new Logger(DocumentRenderService.name);
  private readonly templateCache = new LruCache<Buffer>(TEMPLATE_CACHE_SIZE);
  private readonly previewCache = new LruCache<Buffer>(PREVIEW_CACHE_SIZE);
  /** Free preview slots; each owns a LibreOffice profile reused across runs */
  private readonly freeSlots = Array.from({ length: PREVIEW_MAX_CONCURRENT }, (_, i) => i);
  private readonly previewQueue: Array<(slot: number) => void> = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
  ) {}

  /** Remove preview profiles left behind by API processes that are gone */
  onModuleInit() {
    const tempDir = path.join(process.cwd(), 'temp-doc-gen');
    if (!fs.existsSync(tempDir)) return;
    for (const name of fs.readdirSync(tempDir)) {
      const match = /^lo-profile-preview-(\d+)-\d+$/.exec(name);
      if (!match || Number(match[1]) === process.pid) continue;
      if (this.isProcessAlive(Number(match[1]))) continue;
      fs.rmSync(path.join(tempDir, name), { recursive: true, force: true });
    }
  }

  private isProcessAlive(pid: number) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e: any) {
      return e?.code === 'EPERM';
    }
  }

  /** Fill the DOCX template; tag/syntax errors surface as a BadRequest */
  compileDocx(templateBuffer: Buffer, data: any): Buffer {
    try {
      const zip = new PizZip(templateBuffer);
      const doc = new Docxtemplater(zip, {
        paragraphLoop: true,
        linebreaks: true,
      });
      doc.render(data);
      return doc.getZip().generate({ type: 'nodebuffer' });
    } catch (error: any) {
      const details = (error?.properties?.errors as any[] | undefined)
        ?.map((e) => e?.properties?.explanation)
        .filter(Boolean)
        .join('; ');
      throw new BadRequestException(
        `Template DOCX tidak valid: ${details || error.message}`,
      );
    }
  }

  async convertDocxToPdf(docxBuffer: Buffer): Promise<Buffer> {
    const [pdf] = await this.convertManyDocxToPdf([docxBuffer]);
    return pdf;
  }

  /**
   * Convert several DOCX files with a single LibreOffice process; much faster
   * than one process per file because start-up dominates the cost.
   */
  async convertManyDocxToPdf(
    docxBuffers: Buffer[],
    /** Reuse this LibreOffice profile (skips its slow first-run setup); caller ensures exclusive use */
    persistentProfile?: string,
  ): Promise<Buffer[]> {
    if (docxBuffers.length === 0) return [];

    const tempDir = path.join(process.cwd(), 'temp-doc-gen');
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true });
    }

    const batchId = crypto.randomUUID();
    const names = docxBuffers.map((_, i) => `${batchId}-${i}`);
    const docxPaths = names.map((n) => path.join(tempDir, `${n}.docx`));
    const pdfPaths = names.map((n) => path.join(tempDir, `${n}.pdf`));
    docxBuffers.forEach((buffer, i) => fs.writeFileSync(docxPaths[i], buffer));

    const sofficePath =
      process.env.LIBREOFFICE_PATH ||
      (process.platform === 'win32'
        ? 'C:\\Program Files\\LibreOffice\\program\\soffice.exe'
        : 'soffice');

    // Isolated user profile per conversion: soffice refuses to run concurrently
    // on a shared profile (it silently hands off to the running instance).
    const profileDir = path.join(
      tempDir,
      persistentProfile ? `lo-profile-${persistentProfile}` : `lo-profile-${batchId}`,
    );
    const profileUrl = pathToFileURL(profileDir).href;

    try {
      const files = docxPaths.map((p) => `"${p}"`).join(' ');
      const cmd = `"${sofficePath}" "-env:UserInstallation=${profileUrl}" --headless --norestore --convert-to pdf --outdir "${tempDir}" ${files}`;
      await execAsync(cmd, { timeout: 120_000 });

      return pdfPaths.map((p) => {
        if (!fs.existsSync(p)) {
          throw new Error('LibreOffice did not generate the PDF file.');
        }
        return fs.readFileSync(p);
      });
    } catch (error: any) {
      this.logger.error(`LibreOffice conversion failed: ${error.message}`);
      throw error;
    } finally {
      for (const p of [...docxPaths, ...pdfPaths]) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
        } catch (e) {
          this.logger.warn(`Failed to clean up temp file ${p}: ${e}`);
        }
      }
      if (!persistentProfile) {
        fs.rmSync(profileDir, { recursive: true, force: true });
      }
    }
  }

  async mergePdfBuffers(buffers: Buffer[]): Promise<Buffer> {
    if (buffers.length === 0) {
      throw new Error('No PDF buffers to merge.');
    }
    if (buffers.length === 1) {
      return buffers[0];
    }

    const mergedPdf = await PDFDocument.create();
    for (const buffer of buffers) {
      const pdf = await PDFDocument.load(buffer);
      const copiedPages = await mergedPdf.copyPages(pdf, pdf.getPageIndices());
      copiedPages.forEach((page) => mergedPdf.addPage(page));
    }
    return Buffer.from(await mergedPdf.save());
  }

  /**
   * Assembly condition such as "HAS_BA == true", evaluated against the
   * placeholder values; any error counts as false.
   */
  evaluateCondition(
    conditionStr: string | null | undefined,
    placeholder: Record<string, any>,
  ): boolean {
    if (!conditionStr) return true;
    try {
      const keys = Object.keys(placeholder);
      const values = Object.values(placeholder);
      const fn = new Function(...keys, `return ${conditionStr};`);
      return fn(...values);
    } catch (e) {
      this.logger.warn(`Failed to evaluate condition "${conditionStr}": ${e}`);
      return false;
    }
  }

  /** Template DOCX by object key; keys change per version so caching is safe */
  async getTemplateBuffer(objectKey: string): Promise<Buffer> {
    const cached = this.templateCache.get(objectKey);
    if (cached) return cached;
    const buffer = await this.storageService.getFileBuffer(objectKey);
    this.templateCache.set(objectKey, buffer);
    return buffer;
  }

  /**
   * Live preview: main template plus its assembly section templates, without
   * PDF attachments, converted in one LibreOffice run. Nothing is stored.
   */
  async renderPreview(
    template: { id: number; objectKey: string; assemblySchema: unknown },
    placeholder: Record<string, any>,
  ): Promise<Buffer> {
    const cacheKey = crypto
      .createHash('sha256')
      .update(JSON.stringify([template.id, template.objectKey, template.assemblySchema, placeholder]))
      .digest('hex');
    const cached = this.previewCache.get(cacheKey);
    if (cached) return cached;

    const docxBuffers = [
      this.compileDocx(await this.getTemplateBuffer(template.objectKey), placeholder),
    ];

    const sections = ((template.assemblySchema as AssemblyItem[]) || []).filter(
      (item) => item.type === 'TEMPLATE' && item.templateCode,
    );
    for (const section of sections) {
      if (!this.evaluateCondition(section.condition, placeholder)) continue;
      const secTemplate = await this.prisma.documentTemplate.findFirst({
        where: { code: section.templateCode!, deletedAt: null },
        select: { objectKey: true },
      });
      if (!secTemplate) continue;
      docxBuffers.push(
        this.compileDocx(await this.getTemplateBuffer(secTemplate.objectKey), placeholder),
      );
    }

    const pdf = await this.withPreviewSlot(async (slot) =>
      this.mergePdfBuffers(
        await this.convertManyDocxToPdf(docxBuffers, `preview-${process.pid}-${slot}`),
      ),
    );
    this.previewCache.set(cacheKey, pdf);
    return pdf;
  }

  private async withPreviewSlot<T>(task: (slot: number) => Promise<T>): Promise<T> {
    let slot = this.freeSlots.pop();
    if (slot === undefined) {
      if (this.previewQueue.length >= PREVIEW_MAX_WAITING) {
        throw new ServiceUnavailableException(
          'Server sedang sibuk membuat preview, coba lagi sebentar.',
        );
      }
      // A finishing task hands its slot over directly
      slot = await new Promise<number>((resolve) => this.previewQueue.push(resolve));
    }
    try {
      return await task(slot);
    } finally {
      const next = this.previewQueue.shift();
      if (next) next(slot);
      else this.freeSlots.push(slot);
    }
  }
}
