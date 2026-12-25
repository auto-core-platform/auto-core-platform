-- AUT-4527: marks "booked by hand" for events that are not in the booking file. Expand-only: one new table.

-- CreateTable
CREATE TABLE "accounting_manual_bookings" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "marked_by_user_id" TEXT,
    "marked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accounting_manual_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounting_manual_bookings_tenant_id_legal_entity_id_month__key" ON "accounting_manual_bookings"("tenant_id", "legal_entity_id", "month", "kind");

-- AddForeignKey
ALTER TABLE "accounting_manual_bookings" ADD CONSTRAINT "accounting_manual_bookings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_manual_bookings" ADD CONSTRAINT "accounting_manual_bookings_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounting_manual_bookings" ADD CONSTRAINT "accounting_manual_bookings_marked_by_user_id_fkey" FOREIGN KEY ("marked_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
