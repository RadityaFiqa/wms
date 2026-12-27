-- CreateTable
CREATE TABLE "TagihanExcludedItem" (
    "id" SERIAL NOT NULL,
    "uuid" TEXT NOT NULL,
    "tagihanId" INTEGER NOT NULL,
    "documentReferenceItemId" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "TagihanExcludedItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TagihanCostComponent" (
    "id" SERIAL NOT NULL,
    "uuid" TEXT NOT NULL,
    "tagihanId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "costPerUnit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "subtotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "TagihanCostComponent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TagihanExcludedItem_uuid_key" ON "TagihanExcludedItem"("uuid");

-- CreateIndex
CREATE INDEX "TagihanExcludedItem_documentReferenceItemId_idx" ON "TagihanExcludedItem"("documentReferenceItemId");

-- CreateIndex
CREATE UNIQUE INDEX "TagihanExcludedItem_tagihanId_documentReferenceItemId_key" ON "TagihanExcludedItem"("tagihanId", "documentReferenceItemId");

-- CreateIndex
CREATE UNIQUE INDEX "TagihanCostComponent_uuid_key" ON "TagihanCostComponent"("uuid");

-- CreateIndex
CREATE INDEX "TagihanCostComponent_tagihanId_sortOrder_idx" ON "TagihanCostComponent"("tagihanId", "sortOrder");

-- AddForeignKey
ALTER TABLE "TagihanExcludedItem" ADD CONSTRAINT "TagihanExcludedItem_tagihanId_fkey" FOREIGN KEY ("tagihanId") REFERENCES "Tagihan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TagihanExcludedItem" ADD CONSTRAINT "TagihanExcludedItem_documentReferenceItemId_fkey" FOREIGN KEY ("documentReferenceItemId") REFERENCES "DocumentReferenceItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TagihanCostComponent" ADD CONSTRAINT "TagihanCostComponent_tagihanId_fkey" FOREIGN KEY ("tagihanId") REFERENCES "Tagihan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

