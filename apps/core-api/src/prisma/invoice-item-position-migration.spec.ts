import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('AUT-2540 invoice item position backfill migration', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'prisma',
      'migrations',
      '20261216090000_aut2540_invoice_item_position_backfill',
      'migration.sql',
    ),
    'utf8',
  );
  const statements = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  it('orders by the frozen snapshot and only writes the position column', () => {
    expect(statements).toContain('WITH ORDINALITY');
    expect(statements).toContain(`i."snapshot" -> 'items'`);
    const setClause = /SET([\s\S]*?)FROM/.exec(statements)?.[1] ?? '';
    expect(setClause.match(/"[a-z_]+"\s*=/g)).toEqual(['"position" =']);
  });

  it('leaves drafts, already-positioned invoices and totals alone', () => {
    expect(statements).toContain(`i."status" <> 'DRAFT'`);
    expect(statements).toContain(`x."position" <> 0`);
    expect(statements).not.toMatch(/total_|line_total|invoice_number|DELETE/i);
    expect(statements).not.toMatch(/UPDATE "invoices"/);
  });
});
