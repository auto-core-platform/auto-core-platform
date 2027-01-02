-- AUT-4909: the signed repair order (Reparaturauftrag), its versioned terms and the setting per legal entity.
-- CreateEnum
CREATE TYPE "RepairOrderRequirement" AS ENUM ('OFF', 'REMIND', 'REQUIRED');

-- CreateEnum
CREATE TYPE "WorkshopRepairOrderStatus" AS ENUM ('PRINTED', 'SIGNED');

-- CreateEnum
CREATE TYPE "WorkshopRepairOrderChannel" AS ENUM ('CHECK_IN', 'TABLET', 'PAPER');

-- CreateEnum
CREATE TYPE "WorkshopRepairOrderPriceMode" AS ENUM ('LINES', 'UPPER_LIMIT', 'BY_EFFORT');

-- AlterTable
ALTER TABLE "legal_entities"
ADD COLUMN     "repair_order_requirement" "RepairOrderRequirement" NOT NULL DEFAULT 'REMIND';

-- AlterTable
ALTER TABLE "workshop_orders"
ADD COLUMN     "repair_order_waiver_reason" VARCHAR(500),
ADD COLUMN     "repair_order_waived_at" TIMESTAMP(3),
ADD COLUMN     "repair_order_waived_by_user_id" TEXT;

-- CreateTable
CREATE TABLE "repair_order_terms_versions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "body_de" VARCHAR(20000) NOT NULL,
    "body_en" VARCHAR(20000) NOT NULL,
    "approved_by_user_id" TEXT,
    "approved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "repair_order_terms_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workshop_repair_orders" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "workshop_order_id" TEXT NOT NULL,
    "status" "WorkshopRepairOrderStatus" NOT NULL,
    "channel" "WorkshopRepairOrderChannel" NOT NULL,
    "locale" VARCHAR(2) NOT NULL,
    "price_mode" "WorkshopRepairOrderPriceMode" NOT NULL,
    "upper_limit_cents" INTEGER,
    "terms_version" INTEGER,
    "snapshot_json" JSONB NOT NULL,
    "content_sha256" CHAR(64) NOT NULL,
    "pdf" BYTEA NOT NULL,
    "pdf_sha256" CHAR(64) NOT NULL,
    "signed_by_name" VARCHAR(200),
    "signed_at" TIMESTAMP(3),
    "scan_storage_bucket" TEXT,
    "scan_storage_key" TEXT,
    "scan_sha256" CHAR(64),
    "scan_content_type" TEXT,
    "scan_filename" TEXT,
    "retain_until" DATE,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workshop_repair_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "repair_order_terms_versions_tenant_id_id_key" ON "repair_order_terms_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "repair_order_terms_versions_tenant_id_legal_entity_id_versi_key" ON "repair_order_terms_versions"("tenant_id", "legal_entity_id", "version");

-- CreateIndex
CREATE INDEX "repair_order_terms_versions_tenant_id_idx" ON "repair_order_terms_versions"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "workshop_repair_orders_tenant_id_id_key" ON "workshop_repair_orders"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "workshop_repair_orders_tenant_id_idx" ON "workshop_repair_orders"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_workshop_repair_orders_order" ON "workshop_repair_orders"("tenant_id", "workshop_order_id");

-- AddForeignKey
ALTER TABLE "repair_order_terms_versions" ADD CONSTRAINT "repair_order_terms_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_order_terms_versions" ADD CONSTRAINT "repair_order_terms_versions_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_repair_orders" ADD CONSTRAINT "workshop_repair_orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_repair_orders" ADD CONSTRAINT "workshop_repair_orders_tenant_id_workshop_order_id_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written constraints (Prisma cannot express CHECKs or triggers).
ALTER TABLE "workshop_repair_orders"
  ADD CONSTRAINT "workshop_repair_orders_signed_chk"
  CHECK ("status" <> 'SIGNED' OR ("signed_by_name" IS NOT NULL AND "signed_at" IS NOT NULL));

-- The content never changes; once signed, neither does the signature or its scan.
CREATE FUNCTION "workshop_repair_order_immutable"() RETURNS trigger AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id"
     OR NEW."tenant_id" IS DISTINCT FROM OLD."tenant_id"
     OR NEW."workshop_order_id" IS DISTINCT FROM OLD."workshop_order_id"
     OR NEW."snapshot_json" IS DISTINCT FROM OLD."snapshot_json"
     OR NEW."content_sha256" IS DISTINCT FROM OLD."content_sha256"
     OR NEW."pdf" IS DISTINCT FROM OLD."pdf"
     OR NEW."pdf_sha256" IS DISTINCT FROM OLD."pdf_sha256"
     OR NEW."price_mode" IS DISTINCT FROM OLD."price_mode"
     OR NEW."upper_limit_cents" IS DISTINCT FROM OLD."upper_limit_cents"
     OR NEW."terms_version" IS DISTINCT FROM OLD."terms_version"
     OR NEW."locale" IS DISTINCT FROM OLD."locale"
     OR NEW."created_at" IS DISTINCT FROM OLD."created_at" THEN
    RAISE EXCEPTION 'the content of a repair order never changes' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'SIGNED' AND (
     NEW."status" IS DISTINCT FROM OLD."status"
     OR NEW."channel" IS DISTINCT FROM OLD."channel"
     OR NEW."signed_by_name" IS DISTINCT FROM OLD."signed_by_name"
     OR NEW."signed_at" IS DISTINCT FROM OLD."signed_at"
     OR NEW."scan_storage_bucket" IS DISTINCT FROM OLD."scan_storage_bucket"
     OR NEW."scan_storage_key" IS DISTINCT FROM OLD."scan_storage_key"
     OR NEW."scan_sha256" IS DISTINCT FROM OLD."scan_sha256"
     OR NEW."scan_content_type" IS DISTINCT FROM OLD."scan_content_type"
     OR NEW."scan_filename" IS DISTINCT FROM OLD."scan_filename") THEN
    RAISE EXCEPTION 'a signed repair order never changes' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "workshop_repair_order_immutable_trg"
  BEFORE UPDATE ON "workshop_repair_orders"
  FOR EACH ROW EXECUTE FUNCTION "workshop_repair_order_immutable"();
