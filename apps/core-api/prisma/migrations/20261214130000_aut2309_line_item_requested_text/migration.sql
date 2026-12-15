-- AUT-2309: keep the mechanic's own request text when a part line links a catalog article.
ALTER TABLE "workshop_task_line_items" ADD COLUMN "requested_text" TEXT;
