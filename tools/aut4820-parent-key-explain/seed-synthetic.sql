-- Synthetic AUT-4820 parent-key explain fixture (disposable DB only). Invented data, no production/QA data.
-- Per tenant: 20,000 workshop orders, 60,000 tasks, 300,000 task lines, 40,000 invoices, 240,000 invoice lines.
INSERT INTO tenants (id, name, slug, updated_at)
SELECT 't' || t, 'AUT4820 explain ' || t, 'aut4820-explain-' || t, NOW() FROM generate_series(1, 2) t;

INSERT INTO customers (id, tenant_id, first_name, last_name, "updatedAt")
SELECT 't' || t || '-c', 't' || t, 'Vorname', 'Nachname', NOW() FROM generate_series(1, 2) t;

INSERT INTO vehicles (id, tenant_id, make, model, year, "updatedAt")
SELECT 't' || t || '-v', 't' || t, 'Make', 'Model', 2020, NOW() FROM generate_series(1, 2) t;

INSERT INTO workshop_orders (id, tenant_id, vehicle_id, order_number, "updatedAt")
SELECT 't' || t || '-o' || n, 't' || t, 't' || t || '-v', 'WO-' || n, NOW()
FROM generate_series(1, 20000) n, generate_series(1, 2) t;

-- Rows are inserted interleaved over tenants and parents, as they arrive over time.
INSERT INTO workshop_tasks (id, tenant_id, workshop_order_id, title, "updatedAt")
SELECT 't' || t || '-o' || n || '-k' || k, 't' || t, 't' || t || '-o' || n, 'Task ' || k, NOW()
FROM generate_series(1, 3) k, generate_series(1, 20000) n, generate_series(1, 2) t;

INSERT INTO workshop_task_line_items (id, tenant_id, workshop_task_id, type, item_no, description, quantity, unit_price, "updatedAt")
SELECT w.id || '-l' || l, w.tenant_id, w.id, 'LABOR', 'AW-' || l, 'Line ' || l, 1, 10, NOW()
FROM generate_series(1, 5) l, workshop_tasks w;

INSERT INTO invoices (id, tenant_id, customer_id, due_date, total_net, total_tax, total_gross, "updatedAt")
SELECT 't' || t || '-i' || n, 't' || t, 't' || t || '-c', NOW(), 100, 20, 120, NOW()
FROM generate_series(1, 40000) n, generate_series(1, 2) t;

INSERT INTO invoice_items (id, tenant_id, invoice_id, description, quantity, unit_price, tax_rate, "updatedAt")
SELECT i.id || '-l' || l, i.tenant_id, i.id, 'Line ' || l, 1, 10, 20, NOW()
FROM generate_series(1, 6) l, invoices i;

ANALYZE;
