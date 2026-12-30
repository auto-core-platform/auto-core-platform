-- The statements Prisma sends for reading one workshop order and one invoice (column lists shortened to *).
\echo '== 1 order: tasks'
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM workshop_tasks WHERE tenant_id IN ('t1') AND workshop_order_id IN ('t1-o10000');
\echo '== 2 order: task lines'
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM workshop_task_line_items WHERE tenant_id IN ('t1','t1','t1') AND workshop_task_id IN ('t1-o10000-k1','t1-o10000-k2','t1-o10000-k3');
\echo '== 3 invoice: lines'
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM invoice_items WHERE invoice_id IN ('t1-i20000');
\echo '== 4 invoice: lines, filtered by tenant as the services do'
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM invoice_items WHERE tenant_id = 't1' AND invoice_id = 't1-i20000';
