-- AUT-4061: user-chosen order of workshop tasks and their lines; null = never moved.
ALTER TABLE "workshop_tasks" ADD COLUMN "position" INTEGER;
ALTER TABLE "workshop_task_line_items" ADD COLUMN "position" INTEGER;
