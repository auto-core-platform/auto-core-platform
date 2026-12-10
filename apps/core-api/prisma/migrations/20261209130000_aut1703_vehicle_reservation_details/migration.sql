-- Expand-only (AUT-1703): validity, note, deposit and creator of a vehicle stock reservation.
ALTER TABLE "vehicles" ADD COLUMN "reserved_until" DATE;
ALTER TABLE "vehicles" ADD COLUMN "reservation_note" TEXT;
ALTER TABLE "vehicles" ADD COLUMN "reservation_deposit" DECIMAL(12,2);
ALTER TABLE "vehicles" ADD COLUMN "reserved_at" TIMESTAMP(3);
ALTER TABLE "vehicles" ADD COLUMN "reserved_by_user_id" TEXT;

CREATE INDEX "vehicles_tenant_id_stock_status_reserved_until_idx" ON "vehicles"("tenant_id", "stock_status", "reserved_until");
CREATE INDEX "vehicles_reserved_by_user_id_idx" ON "vehicles"("reserved_by_user_id");

ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_reserved_by_user_id_fkey" FOREIGN KEY ("reserved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
