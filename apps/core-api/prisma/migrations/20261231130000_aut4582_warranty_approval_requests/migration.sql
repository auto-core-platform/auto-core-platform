-- AUT-4582: approval request to the manufacturer before the repair.
CREATE TYPE "WarrantyApprovalStatus" AS ENUM ('ASKED', 'APPROVED', 'APPROVED_IN_PART', 'REFUSED');

CREATE TABLE "warranty_approval_requests" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "workshop_order_id" TEXT NOT NULL,
    "type" "WarrantyClaimType" NOT NULL,
    "status" "WarrantyApprovalStatus" NOT NULL DEFAULT 'ASKED',
    "reason" TEXT NOT NULL,
    "planned_lines" JSONB NOT NULL,
    "planned_amount_net" DECIMAL(12,2) NOT NULL,
    "asked_on" DATE NOT NULL,
    "approval_number" TEXT,
    "valid_until" DATE,
    "parts_share_pct" DECIMAL(5,2),
    "labor_share_pct" DECIMAL(5,2),
    "max_amount_net" DECIMAL(12,2),
    "answered_at" TIMESTAMP(3),
    "previous_request_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warranty_approval_requests_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "warranty_claims" ADD COLUMN "approval_request_id" TEXT;

-- CreateIndex
CREATE INDEX "warranty_approval_requests_tenant_id_idx" ON "warranty_approval_requests"("tenant_id");

-- CreateIndex
CREATE INDEX "warranty_approval_requests_tenant_id_workshop_order_id_idx" ON "warranty_approval_requests"("tenant_id", "workshop_order_id");

-- CreateIndex
CREATE INDEX "warranty_approval_requests_tenant_id_previous_request_id_idx" ON "warranty_approval_requests"("tenant_id", "previous_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "warranty_approval_requests_tenant_id_id_key" ON "warranty_approval_requests"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "warranty_claims_tenant_id_approval_request_id_idx" ON "warranty_claims"("tenant_id", "approval_request_id");

-- AddForeignKey
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_tenant_id_approval_request_id_fkey" FOREIGN KEY ("tenant_id", "approval_request_id") REFERENCES "warranty_approval_requests"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warranty_approval_requests" ADD CONSTRAINT "warranty_approval_requests_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warranty_approval_requests" ADD CONSTRAINT "warranty_approval_requests_tenant_id_workshop_order_id_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warranty_approval_requests" ADD CONSTRAINT "warranty_approval_requests_tenant_id_previous_request_id_fkey" FOREIGN KEY ("tenant_id", "previous_request_id") REFERENCES "warranty_approval_requests"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
