-- AUT-1157 (N2-3b): webhook fan-out. Expand-only: one new table, one enum, three nullable/defaulted columns.

-- CreateEnum
CREATE TYPE "WebhookDeliveryStatus" AS ENUM ('PENDING', 'DELIVERED', 'DEAD');

-- AlterTable
ALTER TABLE "webhook_endpoints" ADD COLUMN "disabled_reason" TEXT,
ADD COLUMN "disabled_at" TIMESTAMP(3),
ADD COLUMN "start_sequence" BIGINT NOT NULL DEFAULT 0;

-- Endpoints that already exist start after the current history, so enabling fan-out sends no backlog.
UPDATE "webhook_endpoints" e
SET "start_sequence" = COALESCE(
    (SELECT MAX(d."sequence") FROM "domain_events" d WHERE d."tenant_id" = e."tenant_id"),
    0
);

-- CreateTable
CREATE TABLE "webhook_deliveries" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "endpoint_id" TEXT NOT NULL,
    "domain_event_id" TEXT NOT NULL,
    "event_sequence" BIGINT NOT NULL,
    "event_type" TEXT NOT NULL,
    "status" "WebhookDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "first_attempt_at" TIMESTAMP(3),
    "next_attempt_at" TIMESTAMP(3) NOT NULL,
    "last_outcome" TEXT,
    "last_status_code" INTEGER,
    "delivered_at" TIMESTAMP(3),
    "dead_at" TIMESTAMP(3),
    "dead_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "webhook_deliveries_tenant_id_endpoint_id_domain_event_id_key" ON "webhook_deliveries"("tenant_id", "endpoint_id", "domain_event_id");

-- CreateIndex
CREATE INDEX "webhook_deliveries_endpoint_status_sequence_idx" ON "webhook_deliveries"("tenant_id", "endpoint_id", "status", "event_sequence");

-- CreateIndex
CREATE INDEX "webhook_deliveries_status_next_attempt_at_idx" ON "webhook_deliveries"("status", "next_attempt_at");

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_tenant_id_endpoint_id_fkey" FOREIGN KEY ("tenant_id", "endpoint_id") REFERENCES "webhook_endpoints"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_tenant_id_domain_event_id_fkey" FOREIGN KEY ("tenant_id", "domain_event_id") REFERENCES "domain_events"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
