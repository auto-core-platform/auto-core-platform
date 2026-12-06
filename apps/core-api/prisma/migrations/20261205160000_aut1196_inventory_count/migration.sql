-- AUT-1196: InventoryCount, lines, append-only entries (ADR-0044 section 8)
-- CreateEnum
CREATE TYPE "InventoryCountStatus" AS ENUM ('DRAFT', 'OPEN', 'COUNTING', 'COMPLETED', 'POSTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InventoryCountScope" AS ENUM ('SITE', 'WAREHOUSE', 'LOCATION_SUBTREE', 'ITEM_LIST');

-- CreateTable
CREATE TABLE "inventory_count_sequences" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "current" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "inventory_count_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_counts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "count_number" TEXT NOT NULL,
    "description" TEXT,
    "scope" "InventoryCountScope" NOT NULL,
    "root_location_id" TEXT,
    "item_ids" TEXT[],
    "effective_date" DATE NOT NULL,
    "blind_count" BOOLEAN NOT NULL DEFAULT false,
    "status" "InventoryCountStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_user_id" TEXT,
    "opened_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "posted_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "finished_counter_ids" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_counts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_count_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "count_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "expected_qty_snapshot" DECIMAL(10,3) NOT NULL,
    "added_on_scanner" BOOLEAN NOT NULL DEFAULT false,
    "counted_qty" DECIMAL(10,3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inventory_count_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_count_entries" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "line_id" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "counted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "counted_by_user_id" TEXT,
    "installation_id" TEXT,
    "ledger_seq_at_count" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_count_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inventory_count_sequences_tenant_id_idx" ON "inventory_count_sequences"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_count_sequences_tenant_id_year_key" ON "inventory_count_sequences"("tenant_id", "year");

-- CreateIndex
CREATE INDEX "inventory_counts_tenant_id_site_id_status_idx" ON "inventory_counts"("tenant_id", "site_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_counts_tenant_id_id_key" ON "inventory_counts"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_counts_tenant_id_count_number_key" ON "inventory_counts"("tenant_id", "count_number");

-- CreateIndex
CREATE INDEX "inventory_count_lines_tenant_id_count_id_idx" ON "inventory_count_lines"("tenant_id", "count_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_count_lines_tenant_id_id_key" ON "inventory_count_lines"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_count_lines_tenant_id_count_id_catalog_item_id_lo_key" ON "inventory_count_lines"("tenant_id", "count_id", "catalog_item_id", "location_id");

-- CreateIndex
CREATE INDEX "inventory_count_entries_tenant_id_line_id_counted_at_idx" ON "inventory_count_entries"("tenant_id", "line_id", "counted_at");

-- AddForeignKey
ALTER TABLE "inventory_count_sequences" ADD CONSTRAINT "inventory_count_sequences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_tenant_id_site_id_root_location_id_fkey" FOREIGN KEY ("tenant_id", "site_id", "root_location_id") REFERENCES "storage_locations"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_lines" ADD CONSTRAINT "inventory_count_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_lines" ADD CONSTRAINT "inventory_count_lines_tenant_id_count_id_fkey" FOREIGN KEY ("tenant_id", "count_id") REFERENCES "inventory_counts"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_lines" ADD CONSTRAINT "inventory_count_lines_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_lines" ADD CONSTRAINT "inventory_count_lines_tenant_id_site_id_location_id_fkey" FOREIGN KEY ("tenant_id", "site_id", "location_id") REFERENCES "storage_locations"("tenant_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_entries" ADD CONSTRAINT "inventory_count_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_entries" ADD CONSTRAINT "inventory_count_entries_tenant_id_line_id_fkey" FOREIGN KEY ("tenant_id", "line_id") REFERENCES "inventory_count_lines"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_count_entries" ADD CONSTRAINT "inventory_count_entries_counted_by_user_id_fkey" FOREIGN KEY ("counted_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "inventory_count_entries"
  ADD CONSTRAINT "inventory_count_entries_quantity_nonnegative" CHECK ("quantity" >= 0);

-- Entries are never updated or deleted (recounts add rows). Deletes are allowed
-- only inside a purge transaction (SELECT set_config('acp.allow_purge', 'on', true)),
-- the same transaction-local flag as the legacy document write-once triggers.
CREATE FUNCTION prevent_inventory_count_entry_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('acp.allow_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'inventory count entries are append-only (delete blocked)'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'inventory count entries are append-only (update blocked)'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER inventory_count_entries_append_only
BEFORE UPDATE OR DELETE ON "inventory_count_entries"
FOR EACH ROW
EXECUTE FUNCTION prevent_inventory_count_entry_change();
