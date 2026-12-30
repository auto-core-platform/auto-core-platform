-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, drop the INVALID index before the retry.
CREATE INDEX CONCURRENTLY "workshop_task_line_items_tenant_id_workshop_task_id_idx" ON "workshop_task_line_items"("tenant_id", "workshop_task_id");
