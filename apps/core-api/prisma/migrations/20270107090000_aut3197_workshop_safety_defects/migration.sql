-- AUT-3197: safety defects reported by mechanics and the office's answer to "customer informed?".
CREATE TABLE "workshop_safety_defects" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "workshop_order_id" TEXT NOT NULL,
    "workshop_task_id" TEXT NOT NULL,
    "proposal_id" TEXT NOT NULL,
    "finding_text" TEXT NOT NULL,
    "reported_by_employee_id" TEXT NOT NULL,
    "customer_informed" BOOLEAN,
    "informed_name" VARCHAR(120),
    "answered_at" TIMESTAMP(3),
    "answered_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workshop_safety_defects_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workshop_safety_defects_tenant_id_proposal_id_key" ON "workshop_safety_defects"("tenant_id", "proposal_id");
CREATE INDEX "workshop_safety_defects_tenant_id_workshop_order_id_idx" ON "workshop_safety_defects"("tenant_id", "workshop_order_id");

ALTER TABLE "workshop_safety_defects" ADD CONSTRAINT "workshop_safety_defects_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workshop_safety_defects" ADD CONSTRAINT "workshop_safety_defects_tenant_id_workshop_order_id_fkey" FOREIGN KEY ("tenant_id", "workshop_order_id") REFERENCES "workshop_orders"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
