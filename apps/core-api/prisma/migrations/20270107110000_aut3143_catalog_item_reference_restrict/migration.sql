-- AUT-3143: a delete of a referenced part must fail instead of silently clearing the reference.
ALTER TABLE "sales_order_items" DROP CONSTRAINT "sales_order_items_catalog_item_id_fkey";
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_catalog_item_id_fkey" FOREIGN KEY ("catalog_item_id") REFERENCES "catalog_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invoice_items" DROP CONSTRAINT "invoice_items_catalog_item_id_fkey";
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_catalog_item_id_fkey" FOREIGN KEY ("catalog_item_id") REFERENCES "catalog_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "labor_package_items" DROP CONSTRAINT "labor_package_items_catalog_item_id_fkey";
ALTER TABLE "labor_package_items" ADD CONSTRAINT "labor_package_items_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- NO ACTION, not RESTRICT: one statement may still delete a part together with the part it replaces.
ALTER TABLE "catalog_items" DROP CONSTRAINT "catalog_items_superseded_by_id_fkey";
ALTER TABLE "catalog_items" ADD CONSTRAINT "catalog_items_superseded_by_id_fkey" FOREIGN KEY ("superseded_by_id") REFERENCES "catalog_items"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
