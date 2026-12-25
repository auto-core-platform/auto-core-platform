-- AUT-4444: deposits received on vehicle reservations.
-- CreateEnum
CREATE TYPE "VehicleDepositStatus" AS ENUM ('HELD', 'APPLIED', 'PAID_BACK', 'CUSTOMER_CREDIT');

-- CreateTable
CREATE TABLE "vehicle_deposits" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "method" "PaymentMethod",
    "received_on" DATE NOT NULL,
    "receipt_number" TEXT,
    "received_by_user_id" TEXT,
    "status" "VehicleDepositStatus" NOT NULL DEFAULT 'HELD',
    "resolved_at" TIMESTAMP(3),
    "resolved_by_user_id" TEXT,
    "invoice_id" TEXT,
    "payment_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicle_deposits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vehicle_deposits_tenant_id_status_idx" ON "vehicle_deposits"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "vehicle_deposits_tenant_id_vehicle_id_idx" ON "vehicle_deposits"("tenant_id", "vehicle_id");

-- CreateIndex
CREATE INDEX "vehicle_deposits_tenant_id_customer_id_idx" ON "vehicle_deposits"("tenant_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_deposits_tenant_id_id_key" ON "vehicle_deposits"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "vehicle_deposits" ADD CONSTRAINT "vehicle_deposits_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_deposits" ADD CONSTRAINT "vehicle_deposits_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_deposits" ADD CONSTRAINT "vehicle_deposits_tenant_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_deposits" ADD CONSTRAINT "vehicle_deposits_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_deposits" ADD CONSTRAINT "vehicle_deposits_received_by_user_id_fkey" FOREIGN KEY ("received_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_deposits" ADD CONSTRAINT "vehicle_deposits_resolved_by_user_id_fkey" FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_deposits" ADD CONSTRAINT "vehicle_deposits_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_deposits" ADD CONSTRAINT "vehicle_deposits_tenant_id_payment_id_fkey" FOREIGN KEY ("tenant_id", "payment_id") REFERENCES "payments"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one open deposit per vehicle.
CREATE UNIQUE INDEX "vehicle_deposits_tenant_id_vehicle_id_held_key" ON "vehicle_deposits"("tenant_id", "vehicle_id") WHERE "status" = 'HELD';

-- Deposits of open reservations from before this change: the payment type is unknown (NULL) and is asked for
-- before the sale can be invoiced.
INSERT INTO "vehicle_deposits"
  ("id", "tenant_id", "site_id", "vehicle_id", "customer_id", "amount", "received_on", "received_by_user_id", "updatedAt")
SELECT gen_random_uuid()::text, v."tenant_id", v."site_id", v."id", v."reserved_for_customer_id", v."reservation_deposit",
  (COALESCE(v."reserved_at", v."updatedAt") AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Vienna')::date,
  v."reserved_by_user_id", CURRENT_TIMESTAMP
FROM "vehicles" v
WHERE v."reservation_deposit" > 0
  AND v."reservation_deposit" < 100000000
  AND v."reserved_for_customer_id" IS NOT NULL
  AND v."site_id" IS NOT NULL;
