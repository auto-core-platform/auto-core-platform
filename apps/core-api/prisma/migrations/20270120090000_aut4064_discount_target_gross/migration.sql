-- AUT-4064: agreed final gross price of an invoice draft.
ALTER TABLE "invoices" ADD COLUMN "global_discount_target_gross" DECIMAL(10,2);
