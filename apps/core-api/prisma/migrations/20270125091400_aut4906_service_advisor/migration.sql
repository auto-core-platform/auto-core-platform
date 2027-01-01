-- AUT-4906: the service adviser who takes care of a workshop order. Old orders stay empty.
ALTER TABLE "workshop_orders" ADD COLUMN "service_advisor_id" TEXT;

ALTER TABLE "workshop_orders" ADD CONSTRAINT "workshop_orders_tenant_id_service_advisor_id_fkey" FOREIGN KEY ("tenant_id", "service_advisor_id") REFERENCES "employees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
