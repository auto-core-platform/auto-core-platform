-- CreateTable
CREATE TABLE "scanner_writes" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "scanner_installation_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "source_location_id" TEXT,
    "target_location_id" TEXT,
    "purchase_order_item_id" TEXT,
    "putaway_line_id" TEXT,
    "movement_group_id" TEXT,
    "fingerprint" TEXT NOT NULL,
    "committed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "flagged_duplicate" BOOLEAN NOT NULL DEFAULT false,
    "duplicate_of_id" TEXT,

    CONSTRAINT "scanner_writes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scanner_writes_tenant_id_scanner_installation_id_user_id_fi_idx" ON "scanner_writes"("tenant_id", "scanner_installation_id", "user_id", "fingerprint", "committed_at");

-- CreateIndex
CREATE INDEX "scanner_writes_tenant_id_flagged_duplicate_committed_at_idx" ON "scanner_writes"("tenant_id", "flagged_duplicate", "committed_at");

-- AddForeignKey
ALTER TABLE "scanner_writes" ADD CONSTRAINT "scanner_writes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_writes" ADD CONSTRAINT "scanner_writes_tenant_id_scanner_installation_id_fkey" FOREIGN KEY ("tenant_id", "scanner_installation_id") REFERENCES "scanner_installations"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_writes" ADD CONSTRAINT "scanner_writes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scanner_writes" ADD CONSTRAINT "scanner_writes_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
