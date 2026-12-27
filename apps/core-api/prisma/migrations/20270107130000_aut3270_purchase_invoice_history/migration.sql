-- AUT-3270: who created and posted an incoming bill. Existing rows stay empty.
ALTER TABLE "purchase_invoices"
  ADD COLUMN "created_by_user_id" TEXT,
  ADD COLUMN "posted_at" TIMESTAMP(3),
  ADD COLUMN "posted_by_user_id" TEXT;

ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_posted_by_user_id_fkey" FOREIGN KEY ("posted_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
