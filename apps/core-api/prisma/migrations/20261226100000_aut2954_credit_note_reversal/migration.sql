-- AUT-2954: a finalized credit note can be taken back by its own counter document.
ALTER TYPE "CreditNoteStatus" ADD VALUE 'REVERSED';

ALTER TABLE "credit_notes"
  ADD COLUMN "reversal_number" TEXT,
  ADD COLUMN "reversal_date" DATE,
  ADD COLUMN "reversal_snapshot" JSONB,
  ADD COLUMN "reversed_at" TIMESTAMP(3);

CREATE UNIQUE INDEX "credit_notes_tenant_id_reversal_number_key"
  ON "credit_notes"("tenant_id", "reversal_number");

ALTER TABLE "credit_note_sequences"
  ADD COLUMN "reversal_current" INTEGER NOT NULL DEFAULT 0;
