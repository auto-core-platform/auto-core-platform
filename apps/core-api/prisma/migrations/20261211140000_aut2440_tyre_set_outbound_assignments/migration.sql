
-- CreateTable
CREATE TABLE "tyre_set_outbound_assignments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "tyre_set_id" TEXT NOT NULL,
    "workshop_order_id" TEXT NOT NULL,
    "assigned_by_user_id" TEXT NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL,
    "released_at" TIMESTAMP(3),
    "released_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tyre_set_outbound_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tyre_set_outbound_assignments_tenant_id_site_id_workshop_or_idx" ON "tyre_set_outbound_assignments"("tenant_id", "site_id", "workshop_order_id");

-- CreateIndex
CREATE INDEX "tyre_set_outbound_assignments_tenant_id_tyre_set_id_idx" ON "tyre_set_outbound_assignments"("tenant_id", "tyre_set_id");

-- AddForeignKey
ALTER TABLE "tyre_set_outbound_assignments" ADD CONSTRAINT "tyre_set_outbound_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tyre_set_outbound_assignments" ADD CONSTRAINT "tyre_set_outbound_assignments_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tyre_set_outbound_assignments" ADD CONSTRAINT "tyre_set_outbound_assignments_tyre_set_fkey" FOREIGN KEY ("tenant_id", "site_id", "vehicle_id", "tyre_set_id") REFERENCES "tyre_sets"("tenant_id", "site_id", "vehicle_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tyre_set_outbound_assignments" ADD CONSTRAINT "tyre_set_outbound_assignments_workshop_order_fkey" FOREIGN KEY ("tenant_id", "site_id", "vehicle_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "site_id", "vehicle_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- One open assignment per order, and no duplicate open (set, order) pair. Released rows stay as history.
CREATE UNIQUE INDEX "tyre_set_outbound_assignments_open_order_key" ON "tyre_set_outbound_assignments"("tenant_id", "workshop_order_id") WHERE "released_at" IS NULL;
CREATE INDEX "tyre_set_outbound_assignments_open_set_idx" ON "tyre_set_outbound_assignments"("tenant_id", "tyre_set_id") WHERE "released_at" IS NULL;
