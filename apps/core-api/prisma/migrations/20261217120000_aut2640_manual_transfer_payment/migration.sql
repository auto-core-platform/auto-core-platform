-- AUT-2640: expand-only; manual bank transfer payments (no camt statement) keep value date, reference and reversal data.
ALTER TABLE "payments" ADD COLUMN "transfer_date" DATE;
ALTER TABLE "payments" ADD COLUMN "transfer_reference" VARCHAR(140);
ALTER TABLE "payments" ADD COLUMN "reversal_reason" TEXT;
ALTER TABLE "payments" ADD COLUMN "reversed_at" TIMESTAMP(3);
