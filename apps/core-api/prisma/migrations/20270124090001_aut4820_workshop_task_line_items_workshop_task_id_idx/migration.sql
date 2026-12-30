-- AUT-4820: index on the parent key. CONCURRENTLY keeps writes running while it builds, so this file
-- holds exactly one statement (no transaction). If it fails, follow "Migrations" in
-- docs/internal/04-Database/aut4820-parent-key-explain-evidence.md before the next deploy.
CREATE INDEX CONCURRENTLY "workshop_task_line_items_tenant_id_workshop_task_id_idx" ON "workshop_task_line_items"("tenant_id", "workshop_task_id");
