-- CreateTable
CREATE TABLE "tyre_set_preparations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "tyre_set_id" TEXT NOT NULL,
    "workshop_order_id" TEXT NOT NULL,
    "prepared_by_user_id" TEXT NOT NULL,
    "prepared_at" TIMESTAMP(3) NOT NULL,
    "unprepared_at" TIMESTAMP(3),
    "unprepared_by_user_id" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tyre_set_preparations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tyre_set_preparations_tenant_id_site_id_workshop_order_id_idx" ON "tyre_set_preparations"("tenant_id", "site_id", "workshop_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "tyre_set_preparations_tenant_id_tyre_set_id_workshop_order__key" ON "tyre_set_preparations"("tenant_id", "tyre_set_id", "workshop_order_id");

-- AddForeignKey
ALTER TABLE "tyre_set_preparations" ADD CONSTRAINT "tyre_set_preparations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tyre_set_preparations" ADD CONSTRAINT "tyre_set_preparations_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tyre_set_preparations" ADD CONSTRAINT "tyre_set_preparations_tenant_id_tyre_set_id_fkey" FOREIGN KEY ("tenant_id", "tyre_set_id") REFERENCES "tyre_sets"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tyre_set_preparations" ADD CONSTRAINT "tyre_set_preparations_tenant_id_workshop_order_id_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
