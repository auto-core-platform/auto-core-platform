-- AUT-4089: free-text parts the parts desk takes out of picking.
ALTER TABLE "workshop_task_line_items" ADD COLUMN "pick_excluded" BOOLEAN NOT NULL DEFAULT false;
