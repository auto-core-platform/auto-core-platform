-- AUT-4108: bin where the picker did not find a part; the reason shown in the parts demand list.
ALTER TABLE "workshop_task_line_items" ADD COLUMN "pick_not_found_bin" TEXT;
