import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { Client } from 'pg';

const apiRoot = join(process.cwd());
const adminUrl = process.env.DATABASE_URL;

function urlForDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

function runPrisma(args: string, databaseUrl: string): void {
  execSync(`npm exec -- prisma ${args}`, {
    cwd: apiRoot,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
    encoding: 'utf8',
  });
}

/** Runs the complete `prisma db seed` against its own freshly migrated, empty database. */
describe('Full seed on an empty database (e2e)', () => {
  const dbName = `seed_empty_${Date.now()}`;
  let admin: Client;
  let db: Client;

  beforeAll(async () => {
    if (!adminUrl) throw new Error('DATABASE_URL is required');
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName}"`);
    const seedUrl = urlForDatabase(adminUrl, dbName);
    runPrisma('migrate deploy', seedUrl);
    runPrisma('db seed', seedUrl);
    db = new Client({ connectionString: seedUrl });
    await db.connect();
  }, 600_000);

  afterAll(async () => {
    await db?.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      await admin.end();
    }
  });

  async function tenantId(): Promise<string> {
    const res = await db.query<{ id: string }>(
      `SELECT id FROM tenants WHERE slug = 'default-workshop'`,
    );
    expect(res.rows).toHaveLength(1);
    return res.rows[0].id;
  }

  it('seeds E12-1..E12-5 with exactly one PURCHASE ledger entry each', async () => {
    const res = await db.query<{ plate: string; purchases: number }>(
      `SELECT v.plate, count(l.id)::int AS purchases
         FROM vehicles v
         LEFT JOIN vehicle_ledger_entries l
           ON l.vehicle_id = v.id AND l.entry_type = 'PURCHASE'
        WHERE v.tenant_id = $1 AND v.plate LIKE 'E12-%'
        GROUP BY v.plate ORDER BY v.plate`,
      [await tenantId()],
    );
    expect(res.rows).toEqual(
      [1, 2, 3, 4, 5].map((n) => ({ plate: `E12-${n}`, purchases: 1 })),
    );
  });

  it('keeps every ledger entry on the tenant of its vehicle and of default-workshop', async () => {
    const id = await tenantId();
    const res = await db.query<{ total: number; foreign: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE l.tenant_id <> $1 OR l.tenant_id <> v.tenant_id)::int AS foreign
         FROM vehicle_ledger_entries l
         JOIN vehicles v ON v.id = l.vehicle_id`,
      [id],
    );
    expect(res.rows[0].total).toBeGreaterThanOrEqual(8);
    expect(res.rows[0].foreign).toBe(0);
  });

  it('seeds the Gewährleistung demo sales and the trade-in demo sale', async () => {
    const id = await tenantId();
    const gw = await db.query(
      `SELECT 1 FROM vehicles WHERE tenant_id = $1 AND plate LIKE 'DEMO-GW-%'`,
      [id],
    );
    expect(gw.rowCount).toBe(3);
    const tradeIn = await db.query(
      `SELECT 1 FROM vehicle_sales WHERE tenant_id = $1 AND sale_number = 'AUT443-TRADE-IN-DEMO' AND trade_in_purchase_id IS NOT NULL`,
      [id],
    );
    expect(tradeIn.rowCount).toBe(1);
  });
});
