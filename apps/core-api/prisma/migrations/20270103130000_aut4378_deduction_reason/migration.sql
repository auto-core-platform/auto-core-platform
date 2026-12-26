-- AUT-4378: reason of a deduction line (free text, negative price) on a workshop order.
ALTER TABLE "workshop_task_line_items" ADD COLUMN "deduction_reason" TEXT;
