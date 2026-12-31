-- AUT-4530: counter handover with a delivery note, its frozen lines, the links to the stock bookings and the number
-- series per legal entity.

-- CreateTable
CREATE TABLE "sales_deliveries" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "sales_order_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "recipient_customer_id" TEXT NOT NULL,
    "delivery_number" TEXT NOT NULL,
    "delivery_date" DATE NOT NULL,
    "delivered_at" TIMESTAMP(3) NOT NULL,
    "delivered_by_user_id" TEXT NOT NULL,
    "picked_up_by" VARCHAR(200),
    "idempotency_key" VARCHAR(128) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_delivery_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_id" TEXT NOT NULL,
    "sales_order_item_id" TEXT NOT NULL,
    "catalog_item_id" TEXT,
    "position" INTEGER NOT NULL,
    "is_labor" BOOLEAN NOT NULL DEFAULT false,
    "part_number" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "unit" TEXT,
    "unit_price" DECIMAL(10,2) NOT NULL,
    "line_discount_type" "DiscountType",
    "line_discount_value" DECIMAL(10,2),
    "net_amount" DECIMAL(10,2) NOT NULL,
    "tax_rate" DECIMAL(5,2) NOT NULL,
    "revenue_group_id" INTEGER,
    "revenue_group_name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_delivery_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_delivery_stock_bookings" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "delivery_line_id" TEXT NOT NULL,
    "inventory_transaction_id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_delivery_stock_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_delivery_sequences" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_entity_id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "current" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sales_delivery_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sales_deliveries_tenant_id_legal_entity_id_delivery_date_idx" ON "sales_deliveries"("tenant_id", "legal_entity_id", "delivery_date");

-- CreateIndex
CREATE INDEX "sales_deliveries_tenant_id_site_id_delivery_date_idx" ON "sales_deliveries"("tenant_id", "site_id", "delivery_date");

-- CreateIndex
CREATE INDEX "sales_deliveries_tenant_id_customer_id_idx" ON "sales_deliveries"("tenant_id", "customer_id");

-- CreateIndex
CREATE INDEX "sales_deliveries_tenant_id_recipient_customer_id_idx" ON "sales_deliveries"("tenant_id", "recipient_customer_id");

-- CreateIndex
CREATE INDEX "sales_deliveries_delivered_by_user_id_idx" ON "sales_deliveries"("delivered_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_deliveries_tenant_id_id_key" ON "sales_deliveries"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_deliveries_tenant_id_sales_order_id_key" ON "sales_deliveries"("tenant_id", "sales_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_deliveries_tenant_id_delivery_number_key" ON "sales_deliveries"("tenant_id", "delivery_number");

-- CreateIndex
CREATE UNIQUE INDEX "sales_deliveries_tenant_id_idempotency_key_key" ON "sales_deliveries"("tenant_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "sales_delivery_lines_tenant_id_delivery_id_idx" ON "sales_delivery_lines"("tenant_id", "delivery_id");

-- CreateIndex
CREATE INDEX "sales_delivery_lines_tenant_id_catalog_item_id_idx" ON "sales_delivery_lines"("tenant_id", "catalog_item_id");

-- CreateIndex
CREATE INDEX "sales_delivery_lines_tenant_id_revenue_group_id_idx" ON "sales_delivery_lines"("tenant_id", "revenue_group_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_delivery_lines_tenant_id_id_key" ON "sales_delivery_lines"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_delivery_lines_tenant_id_sales_order_item_id_key" ON "sales_delivery_lines"("tenant_id", "sales_order_item_id");

-- CreateIndex
CREATE INDEX "sales_delivery_stock_bookings_tenant_id_delivery_line_id_idx" ON "sales_delivery_stock_bookings"("tenant_id", "delivery_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_delivery_stock_bookings_tenant_id_id_key" ON "sales_delivery_stock_bookings"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_delivery_stock_bookings_tenant_id_inventory_transacti_key" ON "sales_delivery_stock_bookings"("tenant_id", "inventory_transaction_id");

-- CreateIndex
CREATE INDEX "sales_delivery_sequences_tenant_id_idx" ON "sales_delivery_sequences"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_delivery_sequences_tenant_id_legal_entity_id_year_key" ON "sales_delivery_sequences"("tenant_id", "legal_entity_id", "year");

-- AddForeignKey
ALTER TABLE "sales_deliveries" ADD CONSTRAINT "sales_deliveries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_deliveries" ADD CONSTRAINT "sales_deliveries_tenant_id_legal_entity_id_fkey" FOREIGN KEY ("tenant_id", "legal_entity_id") REFERENCES "legal_entities"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_deliveries" ADD CONSTRAINT "sales_deliveries_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_deliveries" ADD CONSTRAINT "sales_deliveries_tenant_id_sales_order_id_fkey" FOREIGN KEY ("tenant_id", "sales_order_id") REFERENCES "sales_orders"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_deliveries" ADD CONSTRAINT "sales_deliveries_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_deliveries" ADD CONSTRAINT "sales_deliveries_tenant_id_recipient_customer_id_fkey" FOREIGN KEY ("tenant_id", "recipient_customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_deliveries" ADD CONSTRAINT "sales_deliveries_delivered_by_user_id_fkey" FOREIGN KEY ("delivered_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_lines" ADD CONSTRAINT "sales_delivery_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_lines" ADD CONSTRAINT "sales_delivery_lines_tenant_id_delivery_id_fkey" FOREIGN KEY ("tenant_id", "delivery_id") REFERENCES "sales_deliveries"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_lines" ADD CONSTRAINT "sales_delivery_lines_tenant_id_sales_order_item_id_fkey" FOREIGN KEY ("tenant_id", "sales_order_item_id") REFERENCES "sales_order_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_lines" ADD CONSTRAINT "sales_delivery_lines_tenant_id_catalog_item_id_fkey" FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_lines" ADD CONSTRAINT "sales_delivery_lines_tenant_id_revenue_group_id_fkey" FOREIGN KEY ("tenant_id", "revenue_group_id") REFERENCES "revenue_groups"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_stock_bookings" ADD CONSTRAINT "sales_delivery_stock_bookings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_stock_bookings" ADD CONSTRAINT "sales_delivery_stock_bookings_tenant_id_delivery_line_id_fkey" FOREIGN KEY ("tenant_id", "delivery_line_id") REFERENCES "sales_delivery_lines"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_stock_bookings" ADD CONSTRAINT "sales_delivery_stock_bookings_tenant_id_inventory_transact_fkey" FOREIGN KEY ("tenant_id", "inventory_transaction_id") REFERENCES "inventory_transactions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_delivery_sequences" ADD CONSTRAINT "sales_delivery_sequences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Delivery note prefix per legal entity: the primary (oldest) entity LS-, further entities LS2-, LS3-, ... .
ALTER TABLE "legal_entity_finance_settings" ADD COLUMN "delivery_note_prefix" TEXT NOT NULL DEFAULT 'LS-{YYYY}-';

UPDATE "legal_entity_finance_settings" s
SET "delivery_note_prefix" =
  'LS' || (CASE WHEN ranked."rank" = 1 THEN '' ELSE ranked."rank"::text END) || '-{YYYY}-'
FROM (
  SELECT le."id", le."tenant_id",
         ROW_NUMBER() OVER (PARTITION BY le."tenant_id" ORDER BY le."createdAt", le."id") AS "rank"
  FROM "legal_entities" le
) ranked
WHERE ranked."id" = s."legal_entity_id" AND ranked."tenant_id" = s."tenant_id";

-- CreateIndex
CREATE UNIQUE INDEX "legal_entity_finance_settings_tenant_id_delivery_note_prefi_key" ON "legal_entity_finance_settings"("tenant_id", "delivery_note_prefix");
