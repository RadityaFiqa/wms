import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '@/core/prisma/prisma.service';
import { StorageService } from '@/modules/storage/storage.service';
import { DocumentGenerationService } from '@/modules/document/document-generation.service';
import { BURUH_ORDER_BY } from '@/modules/buruh/buruh-order.utils';
import {
  TAGIHAN_PURPOSE_LABELS,
  TAGIHAN_QUANTITY_KEY,
  TAGIHAN_RATE_KEY,
  allocationDifference,
  canonicalTagihanKey,
  checkTagihanTemplateTags,
  editableTagihanKeys,
  expandToTemplateKeys,
  formatBulanTahunId,
  formatNumberId,
  formatPeriodeId,
  formatTanggalId,
  getSecondaryQty,
  isReprocessTagihanType,
  parseNumberId,
  rateForQuantity,
  suggestNextNomorSurat,
  terbilangRupiah,
  toRupiahInteger,
  type GenerateSuratPermohonanInput,
  type GenerateTandaTerimaInput,
  type BeritaAcaraFields,
  type FormKualitasFields,
  type GenerateBeritaAcaraInput,
  type GenerateFormKualitasInput,
  type QuantityPurpose,
  type TagihanDocumentComponent,
  type TagihanDocumentPrefill,
  type TagihanDocumentPurpose,
  type TagihanDocumentTemplateOption,
  type TagihanGeneratedDocumentItem,
} from '@bulog-wms/schema';
import type { Prisma } from '@prisma/client';
import { templatePlaceholderKeys } from '@/modules/document/template-placeholder-keys';
import {
  beritaAcaraDefaults,
  beritaAcaraValues,
  formKualitasDefaults,
  formKualitasValues,
  productTitle,
  receivingDocuments,
} from '@/modules/tagihan/reprocess-document.builder';

// A PROCESSING generation without a heartbeat for this long is treated as stuck
const STUCK_AFTER_MS = 10 * 60 * 1000;

// Remembered per warehouse from the last Tanda Terima
const TT_REMEMBERED_KEYS = ['nama_gudang', 'kanwil', 'kota', 'kepala_gudang'];

const FILE_PREFIX: Record<TagihanDocumentPurpose, string> = {
  SURAT_PERMOHONAN: 'Surat_Permohonan',
  TANDA_TERIMA: 'Tanda_Terima',
  BERITA_ACARA_RAMPUNG: 'BA_Rampung',
  FORM_KUALITAS: 'Form_Kualitas',
};

// Odoo product names carry an internal code prefix, e.g. "[A0080037Z] JAGUNG ..."
const productLabel = (name: string) => name.replace(/^\[[^\]]*\]\s*/, '').trim();

type TagihanForDocuments = Prisma.TagihanGetPayload<{
  include: {
    summaries: true;
    costComponents: true;
    excludedItems: { select: { documentReferenceItemId: true } };
    warehouse: { select: { name: true; address: true } };
    documentReferences: {
      include: {
        documentReference: {
          select: {
            id: true;
            uuid: true;
            documentNumber: true;
            pickingTypeCode: true;
            dateDone: true;
            scheduledDate: true;
            refFax: true;
            items: { select: { id: true; productName: true; uom: true; quantity: true } };
          };
        };
      };
    };
  };
}>;

@Injectable()
export class TagihanDocumentService {
  private readonly logger = new Logger(TagihanDocumentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storageService: StorageService,
    private readonly documentGeneration: DocumentGenerationService,
  ) {}

  /**
   * Active templates for the purpose that match the Tagihan type (or all
   * types), scoped to this warehouse or global; most specific first.
   */
  async listTemplates(
    warehouseId: number,
    tagihanUuid: string,
    purpose: TagihanDocumentPurpose,
  ): Promise<TagihanDocumentTemplateOption[]> {
    const tagihan = await this.findTagihan(warehouseId, tagihanUuid);
    const templates = await this.findMatchingTemplates(
      warehouseId,
      tagihan.type,
      purpose,
    );

    return templates.map((t) => {
      const placeholders = (t.placeholderSchema as any[]) || [];
      return {
        uuid: t.uuid,
        code: t.code,
        name: t.name,
        description: t.description,
        version: t.version,
        tagihanType: t.tagihanType,
        isWarehouseSpecific: t.warehouseId !== null,
        placeholderSchema: placeholders,
        customKeys: checkTagihanTemplateTags(
          purpose,
          templatePlaceholderKeys(placeholders),
        ).customKeys,
      };
    });
  }

  /**
   * Autofill values computed from the Tagihan; locked keys are recomputed on
   * generate, so the client can only change the editable ones.
   */
  async prefill(
    warehouseId: number,
    tagihanUuid: string,
    purpose: TagihanDocumentPurpose,
    timeZone: string,
    templateUuid?: string,
  ): Promise<TagihanDocumentPrefill> {
    const tagihan = await this.findTagihanForDocuments(warehouseId, tagihanUuid);
    if (purpose === 'SURAT_PERMOHONAN') {
      return this.prefillSuratPermohonan(tagihan, timeZone, templateUuid);
    }
    if (purpose === 'TANDA_TERIMA') return this.prefillTandaTerima(tagihan, timeZone);
    this.assertReprocess(tagihan);
    return purpose === 'BERITA_ACARA_RAMPUNG'
      ? this.prefillBeritaAcara(tagihan, timeZone)
      : this.prefillFormKualitas(tagihan, timeZone);
  }

  async generateSuratPermohonan(
    warehouseId: number,
    tagihanUuid: string,
    body: GenerateSuratPermohonanInput,
    userId: number,
    timeZone: string,
  ) {
    const tagihan = await this.findTagihanForDocuments(warehouseId, tagihanUuid);
    const template = await this.findAllowedTemplate(
      warehouseId,
      tagihan.type,
      'SURAT_PERMOHONAN',
      body.templateUuid,
    );

    const prefill = await this.prefillSuratPermohonan(
      tagihan,
      timeZone,
      template.uuid,
    );
    const values = this.mergeValues(
      'SURAT_PERMOHONAN',
      prefill.values,
      body.values,
      prefill.editableKeys,
      this.templateCustomKeys(template, 'SURAT_PERMOHONAN'),
    );
    this.applyEditedQuantity('SURAT_PERMOHONAN', prefill.values, values, tagihan.totalAmount);
    if (body.rincianKuantum && isReprocessTagihanType(tagihan.type)) {
      values.rincian = this.applyRincianQuantities(prefill.values.rincian, body.rincianKuantum);
    }
    const nomorSurat = String(values.nomor_surat || '').trim();
    if (!nomorSurat) {
      throw new BadRequestException('Nomor surat wajib diisi.');
    }

    return this.startGeneration({
      tagihan,
      template,
      purpose: 'SURAT_PERMOHONAN',
      userId,
      warehouseId,
      documentNumber: nomorSurat,
      values,
      snapshot: { values, templateVersion: template.version },
    });
  }

  async generateTandaTerima(
    warehouseId: number,
    tagihanUuid: string,
    body: GenerateTandaTerimaInput,
    userId: number,
    timeZone: string,
  ) {
    const tagihan = await this.findTagihanForDocuments(warehouseId, tagihanUuid);

    const template = await this.resolveTemplate(tagihan, 'TANDA_TERIMA', body.templateUuid);

    const totalPayment = toRupiahInteger(tagihan.totalAmount);
    if (totalPayment <= 0) {
      throw new BadRequestException(
        'Total tagihan masih Rp 0, tanda terima tidak dapat dibuat.',
      );
    }

    // Recipients must be active, non-deleted buruh of this warehouse; rows
    // follow the Buruh Management order regardless of the submitted order
    const buruhs = await this.prisma.buruh.findMany({
      where: {
        warehouseId,
        deletedAt: null,
        isActive: true,
        uuid: { in: body.recipients.map((r) => r.buruhUuid) },
      },
      orderBy: BURUH_ORDER_BY,
      select: { uuid: true, name: true },
    });
    const nameByUuid = new Map(buruhs.map((b) => [b.uuid, b.name]));
    const unknown = body.recipients.filter((r) => !nameByUuid.has(r.buruhUuid));
    if (unknown.length > 0) {
      throw new BadRequestException(
        'Sebagian buruh yang dipilih tidak ditemukan atau sudah nonaktif. Muat ulang daftar buruh.',
      );
    }

    const difference = allocationDifference(totalPayment, body.recipients);
    if (difference !== 0) {
      throw new BadRequestException(
        `Jumlah pembayaran buruh harus sama dengan total tagihan (selisih Rp ${formatNumberId(difference)}).`,
      );
    }

    const prefill = await this.prefillTandaTerima(tagihan, timeZone);
    const editable = this.mergeValues(
      'TANDA_TERIMA',
      prefill.values,
      body.values,
      prefill.editableKeys,
      this.templateCustomKeys(template, 'TANDA_TERIMA'),
    );
    this.applyEditedQuantity('TANDA_TERIMA', prefill.values, editable, totalPayment);

    const mandorName =
      prefill.workers?.find((w) => w.isMandor)?.name ??
      nameByUuid.get(body.remainderBuruhUuid) ??
      '';
    const components = this.resolveCostColumns(
      prefill.components ?? [],
      body,
      this.templateKeys(template),
    );
    const recipientByUuid = new Map(body.recipients.map((r) => [r.buruhUuid, r]));
    const orderedRecipients = buruhs.map((b) => ({
      buruhUuid: b.uuid,
      amount: recipientByUuid.get(b.uuid)?.amount ?? 0,
      componentAmounts: recipientByUuid.get(b.uuid)?.componentAmounts ?? [],
    }));
    // {penyaluran_1}, {penyaluran_2}, ... match the columns added to the template
    const numbered = (key: string, items: string[]) =>
      Object.fromEntries(items.map((value, i) => [`${key}_${i + 1}`, value]));
    const rows = orderedRecipients.map((r, i) => ({
      no: i + 1,
      nama: nameByUuid.get(r.buruhUuid),
      penyaluran: formatNumberId(r.amount),
      diterima: formatNumberId(r.amount),
      ...numbered(
        'penyaluran',
        components.map((_, c) => formatNumberId(r.componentAmounts[c])),
      ),
      ganjil: (i + 1) % 2 === 1,
    }));
    const values = {
      ...editable,
      buruh: rows,
      jumlah_buruh: rows.length,
      total_penyaluran: formatNumberId(totalPayment),
      total_diterima: formatNumberId(totalPayment),
      mandor: mandorName,
      ...numbered('tonase', components.map((c) => c.kuantum)),
      ...numbered('upah_per_kg', components.map((c) => c.upahPerKg)),
      ...numbered('total_upah', components.map((c) => formatNumberId(c.amount))),
      ...numbered('total_penyaluran', components.map((c) => formatNumberId(c.amount))),
    };

    return this.startGeneration({
      tagihan,
      template,
      purpose: 'TANDA_TERIMA',
      userId,
      warehouseId,
      documentNumber: tagihan.documentNumber,
      costColumns: components.map((c) => c.name),
      values,
      snapshot: {
        values,
        templateVersion: template.version,
        totalPayment,
        remainderBuruhUuid: body.remainderBuruhUuid,
        components: components.map((c) => ({ ...c })),
        recipients: orderedRecipients.map((r) => ({
          buruhUuid: r.buruhUuid,
          name: nameByUuid.get(r.buruhUuid),
          amount: r.amount,
          componentAmounts: r.componentAmounts,
        })),
      },
    });
  }

  async generateBeritaAcara(
    warehouseId: number,
    tagihanUuid: string,
    body: GenerateBeritaAcaraInput,
    userId: number,
  ) {
    const tagihan = await this.findTagihanForDocuments(warehouseId, tagihanUuid);
    this.assertReprocess(tagihan);
    const { templateUuid, ...fields } = body;
    const template = await this.resolveTemplate(tagihan, 'BERITA_ACARA_RAMPUNG', templateUuid);
    const values = beritaAcaraValues(fields, tagihan.type);

    return this.startGeneration({
      tagihan,
      template,
      purpose: 'BERITA_ACARA_RAMPUNG',
      userId,
      warehouseId,
      documentNumber: fields.nomorBa,
      values: { ...this.blankCustomValues(template, 'BERITA_ACARA_RAMPUNG'), ...values },
      snapshot: { fields, values, templateVersion: template.version },
    });
  }

  /** One Form Kualitas per receiving document; a failure does not stop the others */
  async generateFormKualitas(
    warehouseId: number,
    tagihanUuid: string,
    body: GenerateFormKualitasInput,
    userId: number,
  ) {
    const tagihan = await this.findTagihanForDocuments(warehouseId, tagihanUuid);
    this.assertReprocess(tagihan);
    const template = await this.resolveTemplate(tagihan, 'FORM_KUALITAS', body.templateUuid);

    const receiving = new Map(
      receivingDocuments(tagihan.documentReferences.map((l) => l.documentReference)).map((d) => [d.uuid, d]),
    );
    const forms = body.forms.map(({ documentReferenceUuid, ...fields }) => {
      const document = receiving.get(documentReferenceUuid);
      if (!document) {
        throw new BadRequestException(
          'Sebagian dokumen penerimaan tidak lagi terkait dengan tagihan ini. Buka ulang form.',
        );
      }
      return { document, fields };
    });

    const failed: Array<{ documentNumber: string; message: string }> = [];
    let lastError: unknown;
    for (const { document, fields } of forms) {
      const values = formKualitasValues(fields);
      try {
        await this.startGeneration({
          tagihan,
          template,
          purpose: 'FORM_KUALITAS',
          userId,
          warehouseId,
          documentNumber: fields.nomor || document.documentNumber,
          documentReference: document,
          values: { ...this.blankCustomValues(template, 'FORM_KUALITAS'), ...values },
          snapshot: { fields, values, templateVersion: template.version },
        });
      } catch (err: any) {
        lastError = err;
        failed.push({ documentNumber: document.documentNumber, message: err.message });
      }
    }
    if (failed.length === forms.length) throw lastError;
    return { started: forms.length - failed.length, failed };
  }

  /**
   * Generation history for the Tagihan; stuck jobs are failed on read so the
   * user can retry.
   */
  async listHistory(
    warehouseId: number,
    tagihanUuid: string,
    purpose?: TagihanDocumentPurpose,
  ): Promise<TagihanGeneratedDocumentItem[]> {
    const tagihan = await this.findTagihan(warehouseId, tagihanUuid);
    await this.failStuckGenerations(tagihan.id);

    const docs = await this.prisma.documentGenerated.findMany({
      where: {
        tagihanId: tagihan.id,
        deletedAt: null,
        tagihanPurpose: purpose ?? { not: null },
      },
      orderBy: { generatedAt: 'desc' },
      include: {
        template: { select: { name: true, version: true } },
        generator: { select: { name: true } },
        documentReference: { select: { uuid: true } },
        tagihanFiles: {
          select: { uuid: true, fileName: true, mimeType: true },
          orderBy: { id: 'asc' },
        },
      },
    });

    return docs.map((d) => ({
      uuid: d.uuid,
      purpose: d.tagihanPurpose as TagihanDocumentPurpose,
      title: d.title,
      documentNumber: d.documentNumber,
      status: d.status as TagihanGeneratedDocumentItem['status'],
      progress: d.progress,
      stage: d.stage,
      errorMessage: d.errorMessage,
      generatedAt: d.generatedAt.toISOString(),
      template: d.template,
      generator: d.generator,
      files: d.tagihanFiles,
      documentReferenceUuid: d.documentReference?.uuid ?? null,
    }));
  }

  async getFileUrl(
    warehouseId: number,
    tagihanUuid: string,
    docUuid: string,
    kind: 'preview' | 'pdf' | 'docx',
  ) {
    const tagihan = await this.findTagihan(warehouseId, tagihanUuid);
    const doc = await this.prisma.documentGenerated.findFirst({
      where: { uuid: docUuid, tagihanId: tagihan.id, deletedAt: null },
    });
    if (!doc) {
      throw new NotFoundException('Dokumen tidak ditemukan.');
    }

    const key = kind === 'docx' ? doc.docxObjectKey : doc.pdfObjectKey;
    if (!key) {
      throw new BadRequestException('File belum siap atau proses generate gagal.');
    }
    const safeName = `${doc.title}`.replace(/[^\w.-]+/g, '_');
    return this.storageService.getFilePrivateUrl(
      key,
      3600,
      kind === 'preview' ? undefined : `${safeName}.${kind}`,
    );
  }

  // -------------------------------------------------------------------------
  // Generation orchestration
  // -------------------------------------------------------------------------

  /**
   * Lock (tagihan, purpose), reject a concurrent run, create the record and
   * enqueue. The lock is transaction-scoped so two requests cannot both pass.
   */
  private async startGeneration(params: {
    tagihan: TagihanForDocuments;
    template: {
      id: number;
      uuid: string;
      categoryId: number;
      version: number;
      placeholderSchema: Prisma.JsonValue;
    };
    purpose: TagihanDocumentPurpose;
    userId: number;
    warehouseId: number;
    documentNumber: string;
    costColumns?: string[];
    values: Record<string, any>;
    snapshot: Record<string, any>;
    /** Form Kualitas: receiving documents are generated independently */
    documentReference?: { id: number; documentNumber: string };
  }) {
    const { tagihan, template, purpose, documentReference } = params;
    const subject = [TAGIHAN_PURPOSE_LABELS[purpose], documentReference?.documentNumber]
      .filter(Boolean)
      .join(' ');
    await this.failStuckGenerations(tagihan.id);

    const record = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${tagihan.id}::int, hashtext(${`TAGIHAN_DOC_${purpose}_${documentReference?.id ?? ''}`}))`;

      const running = await tx.documentGenerated.findFirst({
        where: {
          tagihanId: tagihan.id,
          tagihanPurpose: purpose,
          documentReferenceId: documentReference?.id ?? null,
          status: 'PROCESSING',
          deletedAt: null,
        },
        select: { id: true },
      });
      if (running) {
        throw new ConflictException(
          `${subject} untuk tagihan ini sedang diproses. Tunggu hingga selesai.`,
        );
      }

      return this.documentGeneration.createGenerationRecord(tx, {
        template,
        title: `${subject} ${tagihan.type} - ${tagihan.documentNumber}`,
        documentNumber: params.documentNumber,
        userId: params.userId,
        warehouseId: params.warehouseId,
        tagihan: {
          tagihanId: tagihan.id,
          tagihanPurpose: purpose,
          inputSnapshot: params.snapshot as Prisma.InputJsonValue,
          documentReferenceId: documentReference?.id,
        },
      });
    });

    try {
      await this.documentGeneration.enqueueGeneration({
        documentGeneratedId: record.id,
        templateId: template.id,
        // docxtemplater tags are case-sensitive: render under the template's own names
        placeholder: expandToTemplateKeys(
          purpose,
          params.values,
          this.templateKeys(template),
        ),
        userId: params.userId,
        warehouseId: params.warehouseId,
        costColumns: params.costColumns,
        tagihanAttachment: {
          tagihanId: tagihan.id,
          tagihanUuid: tagihan.uuid,
          fileType: purpose,
          fileBaseName: [
            FILE_PREFIX[purpose],
            tagihan.type,
            tagihan.documentNumber,
            documentReference?.documentNumber,
          ]
            .filter(Boolean)
            .join('_'),
        },
      });
    } catch (err: any) {
      // Never leave a PROCESSING record that blocks retries
      await this.prisma.documentGenerated.update({
        where: { id: record.id },
        data: {
          status: 'FAILED',
          stage: 'FAILED',
          errorMessage: 'Gagal memasukkan antrean generate dokumen.',
        },
      });
      this.logger.error(`Failed to enqueue generation ${record.uuid}: ${err.message}`);
      throw err;
    }

    return { uuid: record.uuid, status: record.status };
  }

  private async failStuckGenerations(tagihanId: number) {
    await this.prisma.documentGenerated.updateMany({
      where: {
        tagihanId,
        status: 'PROCESSING',
        updatedAt: { lt: new Date(Date.now() - STUCK_AFTER_MS) },
      },
      data: {
        status: 'FAILED',
        stage: 'FAILED',
        errorMessage: 'Proses generate terhenti. Silakan coba lagi.',
      },
    });
  }

  /**
   * Prefill + client edits: only editable standard keys and template-specific
   * custom keys can be overridden; derived keys always come from the Tagihan.
   */
  private mergeValues(
    purpose: TagihanDocumentPurpose,
    base: Record<string, any>,
    input: Record<string, any> | undefined,
    editableKeys: string[],
    customKeys: string[],
  ) {
    const merged = { ...base };
    for (const [key, value] of Object.entries(input || {})) {
      // Template tags may arrive as e.g. "TANGGAL"; store them under the standard key
      const canonical = canonicalTagihanKey(purpose, key);
      if (canonical && editableKeys.includes(canonical)) {
        merged[canonical] = value === null || value === undefined ? '' : String(value).trim();
      } else if (customKeys.includes(key)) {
        merged[key] = value;
      }
    }
    return merged;
  }

  /**
   * An edited quantity only changes the printed document: the amount stays, so
   * the rate follows.
   */
  private applyEditedQuantity(
    purpose: QuantityPurpose,
    prefilled: Record<string, any>,
    values: Record<string, any>,
    amount: number,
  ) {
    const key = TAGIHAN_QUANTITY_KEY[purpose];
    if (values[key] === prefilled[key]) return;
    const edited = this.reformatQuantity(values[key], amount);
    values[key] = edited.quantity;
    values[TAGIHAN_RATE_KEY[purpose]] = edited.rate;
  }

  private applyRincianQuantities(rows: Array<Record<string, any>>, quantities: string[]) {
    if (quantities.length !== rows.length) {
      throw new BadRequestException('Rincian tagihan sudah berubah. Buka ulang form generate.');
    }
    return rows.map((row, i) => {
      if (quantities[i].trim() === row.kuantum) return row;
      const edited = this.reformatQuantity(quantities[i], parseNumberId(row.jumlah) ?? 0);
      return { ...row, kuantum: edited.quantity, biaya: edited.rate };
    });
  }

  private reformatQuantity(input: unknown, amount: number) {
    const rate = rateForQuantity(toRupiahInteger(amount), input);
    const quantity = parseNumberId(input);
    if (rate === null || quantity === null) {
      throw new BadRequestException(
        'Kuantum harus lebih dari 0 dengan format angka Indonesia, misalnya 49.500 atau 49.500,5.',
      );
    }
    return { quantity: formatNumberId(quantity, 2), rate };
  }

  private templateKeys(template: { placeholderSchema: Prisma.JsonValue }): string[] {
    return templatePlaceholderKeys(template.placeholderSchema);
  }

  private templateCustomKeys(
    template: { placeholderSchema: Prisma.JsonValue },
    purpose: TagihanDocumentPurpose,
  ) {
    // Only top-level custom keys are user-entered values
    return checkTagihanTemplateTags(purpose, this.templateKeys(template)).customKeys.filter(
      (k) => !k.includes('.'),
    );
  }

  // -------------------------------------------------------------------------
  // Prefill builders
  // -------------------------------------------------------------------------

  private async prefillSuratPermohonan(
    tagihan: TagihanForDocuments,
    timeZone: string,
    templateUuid?: string,
  ): Promise<TagihanDocumentPrefill> {
    const metrics = this.computeMetrics(tagihan, timeZone);

    const lastSurat = await this.prisma.documentGenerated.findFirst({
      where: {
        warehouseId: tagihan.warehouseId,
        tagihanPurpose: 'SURAT_PERMOHONAN',
        deletedAt: null,
        ...(templateUuid ? { template: { uuid: templateUuid } } : {}),
      },
      orderBy: { generatedAt: 'desc' },
      select: { documentNumber: true },
    });

    // Rebagging/Reproses ERP documents carry their MO number in refFax
    const moNumbers = new Set<string>();
    for (const link of tagihan.documentReferences) {
      const ref = link.documentReference.refFax?.trim();
      if (ref && /^MO\//i.test(ref)) moNumbers.add(ref);
    }

    const productsByUom = new Map<string, Set<string>>();
    for (const link of tagihan.documentReferences) {
      for (const item of link.documentReference.items) {
        const set = productsByUom.get(item.uom) ?? new Set<string>();
        set.add(productLabel(item.productName));
        productsByUom.set(item.uom, set);
      }
    }

    return {
      purpose: 'SURAT_PERMOHONAN',
      editableKeys: editableTagihanKeys('SURAT_PERMOHONAN', tagihan.type),
      values: {
        nomor_surat: suggestNextNomorSurat(lastSurat?.documentNumber),
        nomor_sdi: tagihan.documentNumber,
        nomor_mo: Array.from(moNumbers).join(', '),
        tanggal_surat: formatTanggalId(new Date(), timeZone),
        periode: metrics.periode,
        komoditas: metrics.komoditas,
        kuantum: formatNumberId(metrics.kuantumKg, 2),
        satuan: 'Kg',
        biaya: formatNumberId(metrics.ratePerKg, 2),
        jumlah: formatNumberId(metrics.total),
        total: formatNumberId(metrics.total),
        terbilang: terbilangRupiah(metrics.total),
        rincian: tagihan.costComponents.length
          ? tagihan.costComponents.map((c) => ({
              komoditas: c.name,
              kuantum: formatNumberId(c.quantity, 2),
              satuan: 'Kg',
              biaya: formatNumberId(c.costPerUnit, 2),
              jumlah: formatNumberId(c.subtotal),
            }))
          : tagihan.summaries.map((s) => ({
              // Summary UOMs don't always match ERP item UOMs; fall back to all products
              komoditas:
                Array.from(productsByUom.get(s.uom) ?? []).join(', ') || metrics.komoditas,
              kuantum: formatNumberId(s.quantity, 2),
              satuan: s.uom,
              biaya: formatNumberId(s.costPerUnit, 2),
              jumlah: formatNumberId(toRupiahInteger(s.subtotal)),
            })),
      },
    };
  }

  private async prefillTandaTerima(
    tagihan: TagihanForDocuments,
    timeZone: string,
  ): Promise<TagihanDocumentPrefill> {
    const metrics = this.computeMetrics(tagihan, timeZone);

    const [workers, lastTandaTerima] = await Promise.all([
      this.prisma.buruh.findMany({
        where: { warehouseId: tagihan.warehouseId, deletedAt: null, isActive: true },
        orderBy: BURUH_ORDER_BY,
        select: { uuid: true, name: true, isMandor: true },
      }),
      this.prisma.documentGenerated.findFirst({
        where: {
          warehouseId: tagihan.warehouseId,
          tagihanPurpose: 'TANDA_TERIMA',
          status: 'GENERATED',
          deletedAt: null,
        },
        orderBy: { generatedAt: 'desc' },
        select: { inputSnapshot: true },
      }),
    ]);

    const remembered = ((lastTandaTerima?.inputSnapshot as any)?.values ?? {}) as Record<string, any>;
    const fromLast = (key: string, fallback: string) =>
      TT_REMEMBERED_KEYS.includes(key) && typeof remembered[key] === 'string' && remembered[key]
        ? remembered[key]
        : fallback;

    const mandor = workers.find((w) => w.isMandor) ?? null;

    return {
      purpose: 'TANDA_TERIMA',
      editableKeys: editableTagihanKeys('TANDA_TERIMA', tagihan.type),
      totalPayment: metrics.total,
      components: tagihan.costComponents.map((c) => ({
        uuid: c.uuid,
        name: c.name,
        kuantum: formatNumberId(c.quantity, 2),
        upahPerKg: formatNumberId(c.costPerUnit, 2),
        amount: toRupiahInteger(c.subtotal),
      })),
      workers,
      defaultRemainderBuruhUuid: mandor?.uuid ?? workers[0]?.uuid ?? null,
      values: {
        judul: `TANDA TERIMA BIAYA ${tagihan.type}`,
        nama_gudang: fromLast('nama_gudang', tagihan.warehouse.name.toUpperCase()),
        kanwil: fromLast('kanwil', ''),
        tanggal: formatTanggalId(new Date(), timeZone),
        tonase: formatNumberId(metrics.kuantumKg, 2),
        upah_per_kg: formatNumberId(metrics.ratePerKg, 2),
        total_upah: formatNumberId(metrics.total),
        kota: fromLast('kota', ''),
        tanggal_ttd: formatBulanTahunId(new Date(), timeZone),
        kepala_gudang: fromLast('kepala_gudang', ''),
        mandor: mandor?.name ?? '',
      },
    };
  }

  private async prefillBeritaAcara(
    tagihan: TagihanForDocuments,
    timeZone: string,
  ): Promise<TagihanDocumentPrefill> {
    const [own, last, lastTandaTerima] = await Promise.all([
      this.lastSnapshot<{ fields?: BeritaAcaraFields }>({
        tagihanId: tagihan.id,
        tagihanPurpose: 'BERITA_ACARA_RAMPUNG',
      }),
      this.lastSnapshot<{ fields?: BeritaAcaraFields }>({
        warehouseId: tagihan.warehouseId,
        tagihanPurpose: 'BERITA_ACARA_RAMPUNG',
      }),
      this.lastSnapshot<{ values?: Record<string, string> }>({
        warehouseId: tagihan.warehouseId,
        tagihanPurpose: 'TANDA_TERIMA',
      }),
    ]);
    const receipt = lastTandaTerima?.values ?? {};
    const defaults = beritaAcaraDefaults(
      tagihan.documentReferences.map((l) => l.documentReference),
      {
        gudang: last?.fields?.rincian[0]?.gudang || productTitle(tagihan.warehouse.name),
        kanwil: last?.fields?.kanwil || (receipt.kanwil ? productTitle(receipt.kanwil) : ''),
        pemimpin: last?.fields?.pemimpin ?? '',
        kota: last?.fields?.kota || receipt.kota || '',
        fallbackDate: tagihan.tagihanDate,
        timeZone,
      },
    );
    return {
      purpose: 'BERITA_ACARA_RAMPUNG',
      editableKeys: [],
      values: {},
      // Making it again keeps its number and dates; quantities follow the Tagihan
      beritaAcara: own?.fields
        ? {
            ...defaults,
            nomorBa: own.fields.nomorBa,
            tanggal: own.fields.tanggal,
            tanggalTtd: own.fields.tanggalTtd,
          }
        : defaults,
    };
  }

  private async prefillFormKualitas(
    tagihan: TagihanForDocuments,
    timeZone: string,
  ): Promise<TagihanDocumentPrefill> {
    const [previous, last] = await Promise.all([
      this.prisma.documentGenerated.findMany({
        where: { tagihanId: tagihan.id, tagihanPurpose: 'FORM_KUALITAS', deletedAt: null },
        orderBy: { id: 'asc' },
        select: { documentReferenceId: true, inputSnapshot: true },
      }),
      this.lastSnapshot<{ fields?: FormKualitasFields }>({
        warehouseId: tagihan.warehouseId,
        tagihanPurpose: 'FORM_KUALITAS',
      }),
    ]);
    // Later runs overwrite earlier ones
    const entered = new Map(
      previous.map((p) => [p.documentReferenceId, (p.inputSnapshot as { fields?: FormKualitasFields } | null)?.fields]),
    );

    return {
      purpose: 'FORM_KUALITAS',
      editableKeys: [],
      values: {},
      forms: receivingDocuments(tagihan.documentReferences.map((l) => l.documentReference)).map((doc) => ({
        documentReferenceUuid: doc.uuid,
        documentNumber: doc.documentNumber,
        fields:
          entered.get(doc.id) ??
          formKualitasDefaults(doc, {
            lokasi: last?.fields?.lokasi || tagihan.warehouse.address || '',
            petugas: last?.fields?.petugas ?? '',
            fallbackDate: tagihan.tagihanDate,
            timeZone,
          }),
      })),
    };
  }

  private async lastSnapshot<T>(where: Prisma.DocumentGeneratedWhereInput): Promise<T | null> {
    const doc = await this.prisma.documentGenerated.findFirst({
      where: { ...where, deletedAt: null },
      orderBy: { generatedAt: 'desc' },
      select: { inputSnapshot: true },
    });
    return (doc?.inputSnapshot as T | undefined) ?? null;
  }

  private assertReprocess(tagihan: { type: string }) {
    if (!isReprocessTagihanType(tagihan.type)) {
      throw new BadRequestException('Dokumen ini hanya untuk tagihan Rebagging dan Reproses.');
    }
  }

  /** Tags outside the contract have no input in the typed forms, so they print empty */
  private blankCustomValues(
    template: { placeholderSchema: Prisma.JsonValue },
    purpose: TagihanDocumentPurpose,
  ): Record<string, string> {
    return Object.fromEntries(this.templateCustomKeys(template, purpose).map((k) => [k, '']));
  }

  private computeMetrics(tagihan: TagihanForDocuments, timeZone: string) {
    // Rebagging/Reproses: IN is the result of OUT, so counting both would double
    // the quantity, and sacks or sheets are not weight. Without OUT documents, IN
    // is all there is.
    let weighed = tagihan.summaries;
    if (isReprocessTagihanType(tagihan.type)) {
      const inKg = weighed.filter((s) => s.uom.toUpperCase() === 'KG');
      if (inKg.length) weighed = inKg;
      const out = weighed.filter((s) => s.documentType === 'OUT');
      if (out.length) weighed = out;
    }
    const kuantumKg = weighed.reduce(
      (sum, s) => sum + getSecondaryQty(s.quantity, s.uom),
      0,
    );
    const total = toRupiahInteger(tagihan.totalAmount);

    const dates = tagihan.documentReferences
      .map((l) => l.documentReference.dateDone ?? l.documentReference.scheduledDate)
      .filter((d): d is Date => !!d)
      .sort((a, b) => a.getTime() - b.getTime());
    const periode = dates.length
      ? formatPeriodeId(dates[0], dates[dates.length - 1], timeZone)
      : formatBulanTahunId(tagihan.tagihanDate, timeZone);

    const products = new Set<string>();
    for (const link of tagihan.documentReferences) {
      for (const item of link.documentReference.items) products.add(productLabel(item.productName));
    }

    return {
      kuantumKg,
      total,
      ratePerKg: kuantumKg > 0 ? total / kuantumKg : 0,
      periode,
      komoditas: Array.from(products).join(', '),
    };
  }

  // -------------------------------------------------------------------------
  // Lookups (always warehouse-scoped)
  // -------------------------------------------------------------------------

  private async findTagihan(warehouseId: number, uuid: string) {
    const tagihan = await this.prisma.tagihan.findFirst({
      where: { uuid, warehouseId },
      select: { id: true, uuid: true, type: true },
    });
    if (!tagihan) {
      throw new NotFoundException('Data Tagihan tidak ditemukan.');
    }
    return tagihan;
  }

  private async findTagihanForDocuments(
    warehouseId: number,
    uuid: string,
  ): Promise<TagihanForDocuments> {
    const tagihan = await this.prisma.tagihan.findFirst({
      where: { uuid, warehouseId },
      include: {
        summaries: true,
        costComponents: { orderBy: { sortOrder: 'asc' } },
        excludedItems: { select: { documentReferenceItemId: true } },
        warehouse: { select: { name: true, address: true } },
        documentReferences: {
          orderBy: { id: 'asc' },
          include: {
            documentReference: {
              select: {
                id: true,
                uuid: true,
                documentNumber: true,
                pickingTypeCode: true,
                dateDone: true,
                scheduledDate: true,
                refFax: true,
                items: { select: { id: true, productName: true, uom: true, quantity: true } },
              },
            },
          },
        },
      },
    });
    if (!tagihan) {
      throw new NotFoundException('Data Tagihan tidak ditemukan.');
    }

    // Items left out of the bill must not appear in its documents either
    const excluded = new Set(tagihan.excludedItems.map((e) => e.documentReferenceItemId));
    for (const { documentReference } of tagihan.documentReferences) {
      documentReference.items = documentReference.items.filter((it) => !excluded.has(it.id));
    }
    return tagihan;
  }

  /**
   * Check the per-component allocation against the current cost split and apply
   * edited quantities. Returns no columns for an unsplit Tagihan.
   */
  private resolveCostColumns(
    components: TagihanDocumentComponent[],
    body: GenerateTandaTerimaInput,
    templateKeys: string[],
  ): TagihanDocumentComponent[] {
    const submitted = body.componentUuids ?? [];
    if (
      submitted.length !== components.length ||
      components.some((c, i) => c.uuid !== submitted[i])
    ) {
      throw new BadRequestException(
        'Susunan biaya tagihan sudah berubah. Buka ulang form Tanda Terima.',
      );
    }
    if (components.length === 0) return [];

    if (!templateKeys.some((k) => k.toLowerCase() === 'buruh.penyaluran')) {
      throw new BadRequestException(
        'Template Tanda Terima harus memiliki kolom {penyaluran} pada tabel buruh agar biaya dapat dipecah per kolom.',
      );
    }
    for (const r of body.recipients) {
      const shares = r.componentAmounts ?? [];
      if (
        shares.length !== components.length ||
        shares.reduce((a, b) => a + b, 0) !== r.amount
      ) {
        throw new BadRequestException('Rincian upah per bagian tidak sesuai jumlah yang diterima buruh.');
      }
    }
    components.forEach((c, i) => {
      const difference = allocationDifference(
        c.amount,
        body.recipients.map((r) => ({ amount: r.componentAmounts![i] })),
      );
      if (difference !== 0) {
        throw new BadRequestException(
          `Pembagian ${c.name} harus sama dengan subtotalnya (selisih Rp ${formatNumberId(difference)}).`,
        );
      }
    });

    const quantities = body.componentKuantum;
    if (quantities && quantities.length !== components.length) {
      throw new BadRequestException('Kuantum per bagian tidak lengkap.');
    }
    return components.map((c, i) => {
      if (!quantities || quantities[i].trim() === c.kuantum) return c;
      const edited = this.reformatQuantity(quantities[i], c.amount);
      return { ...c, kuantum: edited.quantity, upahPerKg: edited.rate };
    });
  }

  private findMatchingTemplates(
    warehouseId: number,
    tagihanType: TagihanForDocuments['type'],
    purpose: TagihanDocumentPurpose,
  ) {
    return this.prisma.documentTemplate.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        tagihanPurpose: purpose,
        AND: [
          { OR: [{ tagihanType }, { tagihanType: null }] },
          { OR: [{ warehouseId }, { warehouseId: null }] },
        ],
      },
      // Warehouse-specific and type-specific templates first (NULLS LAST)
      orderBy: [
        { warehouseId: { sort: 'asc', nulls: 'last' } },
        { tagihanType: { sort: 'asc', nulls: 'last' } },
        { name: 'asc' },
      ],
    });
  }

  /** The chosen template, or the most specific active one */
  private async resolveTemplate(
    tagihan: TagihanForDocuments,
    purpose: TagihanDocumentPurpose,
    templateUuid?: string,
  ) {
    if (templateUuid) {
      return this.findAllowedTemplate(tagihan.warehouseId, tagihan.type, purpose, templateUuid);
    }
    const [first] = await this.findMatchingTemplates(tagihan.warehouseId, tagihan.type, purpose);
    if (!first) {
      throw new BadRequestException(
        `Belum ada template ${TAGIHAN_PURPOSE_LABELS[purpose]} aktif untuk gudang dan tipe tagihan ini.`,
      );
    }
    return first;
  }

  private async findAllowedTemplate(
    warehouseId: number,
    tagihanType: TagihanForDocuments['type'],
    purpose: TagihanDocumentPurpose,
    templateUuid: string,
  ) {
    const templates = await this.findMatchingTemplates(warehouseId, tagihanType, purpose);
    const template = templates.find((t) => t.uuid === templateUuid);
    if (!template) {
      throw new BadRequestException(
        'Template tidak tersedia untuk tipe tagihan ini atau sudah tidak aktif.',
      );
    }
    return template;
  }
}
