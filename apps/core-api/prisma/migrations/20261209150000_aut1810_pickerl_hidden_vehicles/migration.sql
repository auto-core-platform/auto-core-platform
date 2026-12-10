-- Expand-only (AUT-1810): vehicles hidden from the Pickerl due list with a reason.
CREATE TYPE "PickerlHideReason" AS ENUM ('DEREGISTERED', 'SOLD_OR_OTHER_KEEPER', 'OTHER_WORKSHOP', 'CUSTOMER_DECLINED');

CREATE TABLE "pickerl_hidden_vehicles" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "vehicle_id" TEXT NOT NULL,
    "reason" "PickerlHideReason" NOT NULL,
    "note" TEXT,
    "due_month" VARCHAR(7),
    "customer_id" TEXT,
    "hidden_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "hidden_by_member_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pickerl_hidden_vehicles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pickerl_hidden_vehicles_tenant_id_id_key" ON "pickerl_hidden_vehicles"("tenant_id", "id");
CREATE UNIQUE INDEX "pickerl_hidden_vehicles_tenant_id_vehicle_id_key" ON "pickerl_hidden_vehicles"("tenant_id", "vehicle_id");

ALTER TABLE "pickerl_hidden_vehicles" ADD CONSTRAINT "pickerl_hidden_vehicles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pickerl_hidden_vehicles" ADD CONSTRAINT "pickerl_hidden_vehicles_tenant_id_vehicle_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_id") REFERENCES "vehicles"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pickerl_hidden_vehicles" ADD CONSTRAINT "pickerl_hidden_vehicles_tenant_id_hidden_by_member_id_fkey" FOREIGN KEY ("tenant_id", "hidden_by_member_id") REFERENCES "tenant_members"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;
