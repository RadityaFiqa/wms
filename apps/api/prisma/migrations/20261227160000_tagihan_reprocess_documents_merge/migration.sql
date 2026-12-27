-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TagihanDocumentPurpose" ADD VALUE 'BERITA_ACARA_RAMPUNG';
ALTER TYPE "TagihanDocumentPurpose" ADD VALUE 'FORM_KUALITAS';

-- AlterTable
ALTER TABLE "DocumentGenerated" ADD COLUMN     "documentReferenceId" INTEGER;

-- AlterTable
ALTER TABLE "Tagihan" ADD COLUMN     "mergeOrder" JSONB;

-- AlterTable
ALTER TABLE "TagihanFile" ADD COLUMN     "parts" JSONB;

-- CreateIndex
CREATE INDEX "DocumentGenerated_documentReferenceId_idx" ON "DocumentGenerated"("documentReferenceId");

-- AddForeignKey
ALTER TABLE "DocumentGenerated" ADD CONSTRAINT "DocumentGenerated_documentReferenceId_fkey" FOREIGN KEY ("documentReferenceId") REFERENCES "DocumentReference"("id") ON DELETE SET NULL ON UPDATE CASCADE;

