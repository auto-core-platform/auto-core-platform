-- AUT-3992: versioned loan terms, signed loaner protocols and the damage claim deadline.
-- CreateEnum
CREATE TYPE "LoanerClaimRule" AS ENUM ('AT_NOTIFY_30_DAYS', 'AT_COURT_1_YEAR', 'DE_6_MONTHS');

-- CreateEnum
CREATE TYPE "LoanerProtocolPhase" AS ENUM ('HANDOVER', 'RETURN');

-- AlterTable
ALTER TABLE "loaner_bookings" ADD COLUMN     "additional_drivers" VARCHAR(500),
ADD COLUMN     "damage_claim_due_on" DATE,
ADD COLUMN     "damage_claim_rule" "LoanerClaimRule",
ADD COLUMN     "terms_snapshot" JSONB;

-- CreateTable
CREATE TABLE "loaner_terms_versions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "language" VARCHAR(2) NOT NULL,
    "body" VARCHAR(10000) NOT NULL,
    "return_place" VARCHAR(200),
    "deductible_cents" INTEGER,
    "fine_processing_cents" INTEGER,
    "fuel_surcharge_cents" INTEGER,
    "free_km" INTEGER,
    "price_per_km_cents" INTEGER,
    "accident_phone" VARCHAR(50),
    "countries_abroad" VARCHAR(200),
    "vignette" BOOLEAN NOT NULL DEFAULT true,
    "casco" BOOLEAN NOT NULL DEFAULT false,
    "approved_by_user_id" TEXT,
    "approved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loaner_terms_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loaner_protocol_signatures" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "phase" "LoanerProtocolPhase" NOT NULL,
    "signed_by_name" VARCHAR(200) NOT NULL,
    "signed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deductible_acknowledged" BOOLEAN NOT NULL DEFAULT false,
    "pdf" BYTEA NOT NULL,
    "pdf_sha256" VARCHAR(64) NOT NULL,
    "created_by_user_id" TEXT,

    CONSTRAINT "loaner_protocol_signatures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "loaner_terms_versions_tenant_id_id_key" ON "loaner_terms_versions"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "loaner_terms_versions_tenant_id_legal_entity_id_version_key" ON "loaner_terms_versions"("tenant_id", "legal_entity_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "loaner_protocol_signatures_tenant_id_id_key" ON "loaner_protocol_signatures"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "loaner_protocol_signatures_tenant_id_booking_id_phase_key" ON "loaner_protocol_signatures"("tenant_id", "booking_id", "phase");

-- AddForeignKey
ALTER TABLE "loaner_terms_versions" ADD CONSTRAINT "loaner_terms_versions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loaner_terms_versions" ADD CONSTRAINT "loaner_terms_versions_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loaner_protocol_signatures" ADD CONSTRAINT "loaner_protocol_signatures_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loaner_protocol_signatures" ADD CONSTRAINT "loaner_protocol_signatures_tenant_id_booking_id_fkey" FOREIGN KEY ("tenant_id", "booking_id") REFERENCES "loaner_bookings"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
