import * as crypto from 'crypto';
import type { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '@/core/prisma/prisma.service';
import type { StorageService } from '@/modules/storage/storage.service';

/**
 * Store a PDF of which a Tagihan keeps only the newest, replacing the previous
 * one. The old object is removed only after the new file is saved.
 */
export async function replaceTagihanPdf(
  deps: { prisma: PrismaService; storageService: StorageService; logger: Logger },
  params: {
    tagihan: { id: number; uuid: string; type: string; documentNumber: string };
    fileType: string;
    folder: string;
    namePrefix: string;
    buffer: Buffer;
    userId: number;
    fingerprint?: string;
  },
  /** Extra writes that must succeed together with the file */
  alongside?: (tx: Prisma.TransactionClient) => Promise<unknown>,
) {
  const { tagihan, fileType, buffer } = params;
  const safeNumber = tagihan.documentNumber.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const fileName = `${params.namePrefix}_${tagihan.type}_${safeNumber}.pdf`;
  const filePath = `tagihan/${tagihan.uuid}/${params.folder}/${crypto.randomUUID()}-${fileName}`;
  await deps.storageService.uploadBuffer(buffer, filePath, 'application/pdf');

  const { file, replaced } = await deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${tagihan.id}::int, hashtext(${`TAGIHAN_FILE_${fileType}`}))`;
    const previous = await tx.tagihanFile.findMany({
      where: { tagihanId: tagihan.id, fileType },
      select: { id: true, filePath: true },
    });
    await tx.tagihanFile.deleteMany({ where: { id: { in: previous.map((p) => p.id) } } });
    const created = await tx.tagihanFile.create({
      data: {
        tagihanId: tagihan.id,
        filePath,
        fileName,
        fileSize: buffer.length,
        mimeType: 'application/pdf',
        fileType,
        fingerprint: params.fingerprint,
        generatedAt: new Date(),
        uploadedById: params.userId,
      },
    });
    await alongside?.(tx);
    return { file: created, replaced: previous };
  });

  // The new file is already saved; a leftover object only wastes space
  for (const old of replaced) {
    await deps.storageService
      .deleteFileByKey(old.filePath)
      .catch((e) => deps.logger.warn(`Cannot delete ${old.filePath}: ${e.message}`));
  }

  return {
    uuid: file.uuid,
    fileName,
    downloadUrl: await deps.storageService.getFilePrivateUrl(filePath, 3600),
  };
}
