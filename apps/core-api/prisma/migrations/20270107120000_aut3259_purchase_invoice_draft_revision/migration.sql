-- AUT-3259: version of a draft bill's content; a save that names an older one is rejected.
ALTER TABLE "purchase_invoices" ADD COLUMN "draft_revision" INTEGER NOT NULL DEFAULT 0;
