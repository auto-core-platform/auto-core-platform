-- AUT-1737: responsible salesperson of a vehicle sale (nullable; older sales stay unassigned).
ALTER TABLE "vehicle_sales" ADD COLUMN "seller_employee_id" TEXT;

CREATE INDEX "vehicle_sales_tenant_id_seller_employee_id_idx" ON "vehicle_sales"("tenant_id", "seller_employee_id");

ALTER TABLE "vehicle_sales" ADD CONSTRAINT "vehicle_sales_tenant_id_seller_employee_id_fkey" FOREIGN KEY ("tenant_id", "seller_employee_id") REFERENCES "employees"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
