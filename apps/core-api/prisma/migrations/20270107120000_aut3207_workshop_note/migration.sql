-- AUT-3207: note from the office to the workshop; the mechanic sees it, customer documents do not.
ALTER TABLE "workshop_orders" ADD COLUMN "workshop_note" TEXT;
