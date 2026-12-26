-- AUT-4621: the customer takes the car along while the order stays open.
-- Expand-only: a nullable column, a new enum and a new table. Existing orders keep their behaviour.

-- CreateEnum
CREATE TYPE "WorkshopCarAwayReason" AS ENUM ('PART_MISSING', 'CUSTOMER_NEEDS_CAR', 'AWAITING_APPROVAL', 'OTHER');

-- AlterTable
ALTER TABLE "workshop_orders" ADD COLUMN     "car_with_customer_since" TIMESTAMP(3);
ALTER TABLE "workshop_orders" ADD COLUMN "has_car_visits" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "workshop_order_visits" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "workshop_order_id" TEXT NOT NULL,
    "planned_start_at" TIMESTAMP(3),
    "planned_end_at" TIMESTAMP(3),
    "bay_id" TEXT,
    "bay_name" TEXT,
    "mechanic_id" TEXT,
    "mechanic_name" TEXT,
    "left_at" TIMESTAMP(3) NOT NULL,
    "left_odometer" INTEGER NOT NULL,
    "reason" "WorkshopCarAwayReason" NOT NULL,
    "reason_note" VARCHAR(500),
    "taken_by" VARCHAR(200) NOT NULL,
    "drivable" BOOLEAN NOT NULL,
    "safety_note" VARCHAR(500),
    "manager_reason" VARCHAR(500),
    "confirmed_by_user_id" TEXT NOT NULL,
    "loaner_returns" BOOLEAN,
    "returned_at" TIMESTAMP(3),
    "returned_by_user_id" TEXT,
    "returned_odometer" INTEGER,
    "odometer_lower_reason" VARCHAR(500),
    "new_damage_note" VARCHAR(2000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workshop_order_visits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workshop_order_visits_tenant_id_idx" ON "workshop_order_visits"("tenant_id");

-- CreateIndex
CREATE INDEX "workshop_order_visits_tenant_id_workshop_order_id_idx" ON "workshop_order_visits"("tenant_id", "workshop_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "workshop_order_visits_tenant_id_id_key" ON "workshop_order_visits"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "workshop_order_visits" ADD CONSTRAINT "workshop_order_visits_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workshop_order_visits" ADD CONSTRAINT "workshop_order_visits_tenant_id_workshop_order_id_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
