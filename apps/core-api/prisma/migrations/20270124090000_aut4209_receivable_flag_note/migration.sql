-- AUT-4209: note of the mark "disputed" / "instalments" on an open item.
ALTER TABLE "invoice_dunning_states" ADD COLUMN "block_note" VARCHAR(500);
