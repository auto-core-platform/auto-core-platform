-- AUT-4207: collection calls (outcome, note, resubmission day) per customer of the open items.
CREATE TYPE "CollectionContactOutcome" AS ENUM ('REACHED', 'NO_ANSWER', 'PAYMENT_PROMISED', 'INVOICE_NOT_RECEIVED');

CREATE TABLE "customer_collection_contacts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "outcome" "CollectionContactOutcome" NOT NULL,
    "note" VARCHAR(500),
    "follow_up_on" DATE,
    "actor_member_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_collection_contacts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "customer_collection_contacts_tenant_id_id_key" ON "customer_collection_contacts"("tenant_id", "id");
CREATE INDEX "customer_collection_contacts_tenant_id_customer_id_created__idx" ON "customer_collection_contacts"("tenant_id", "customer_id", "created_at");

ALTER TABLE "customer_collection_contacts" ADD CONSTRAINT "customer_collection_contacts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_collection_contacts" ADD CONSTRAINT "customer_collection_contacts_tenant_id_customer_id_fkey" FOREIGN KEY ("tenant_id", "customer_id") REFERENCES "customers"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "customer_collection_contacts" ADD CONSTRAINT "customer_collection_contacts_tenant_id_actor_member_id_fkey" FOREIGN KEY ("tenant_id", "actor_member_id") REFERENCES "tenant_members"("tenant_id", "id") ON DELETE SET NULL ("actor_member_id") ON UPDATE CASCADE;
