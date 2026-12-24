/** AUT-4345: which site the migration marks as default, run on real rows and rolled back. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const migration = readFileSync(
  join(
    process.cwd(),
    'prisma/migrations/20261225090000_aut4345_site_default/migration.sql',
  ),
  'utf8',
);
const backfill = migration.slice(
  migration.indexOf('UPDATE "sites"'),
  migration.indexOf('CREATE UNIQUE INDEX'),
);

type SiteSeed = { code: string; company: string; country: 'AT' | 'DE' };

describe('Default site backfill (e2e, AUT-4345)', () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL });

  beforeAll(() => client.connect());
  afterAll(() => client.end());
  beforeEach(async () => {
    await client.query('BEGIN');
  });
  afterEach(async () => {
    await client.query('ROLLBACK');
  });

  /** Inserts the sites oldest first and returns the code the backfill marks. */
  async function markedCode(sites: SiteSeed[]) {
    const tenantId = randomUUID();
    await client.query(
      'INSERT INTO tenants (id, name, slug, updated_at) VALUES ($1, $2, $1, now())',
      [tenantId, 'Werkstatt'],
    );
    const companies = new Map<string, string>();
    for (const [index, site] of sites.entries()) {
      let companyId = companies.get(site.company);
      if (!companyId) {
        companyId = randomUUID();
        companies.set(site.company, companyId);
        await client.query(
          'INSERT INTO legal_entities (id, tenant_id, name, country_iso, "updatedAt") VALUES ($1, $2, $3, $4, now())',
          [companyId, tenantId, site.company, site.country],
        );
      }
      await client.query(
        'INSERT INTO sites (id, tenant_id, legal_entity_id, code, name, "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, $4, $5, now())',
        [
          randomUUID(),
          tenantId,
          companyId,
          site.code,
          new Date(Date.UTC(2020, 0, index + 1)),
        ],
      );
    }
    await client.query('UPDATE sites SET is_default = false');
    await client.query(backfill);
    const { rows } = await client.query<{ code: string }>(
      'SELECT code FROM sites WHERE tenant_id = $1 AND is_default',
      [tenantId],
    );
    return rows.map((row) => row.code);
  }

  const mistaken: SiteSeed = {
    code: 'MAIN',
    company: 'Werkstatt',
    country: 'AT',
  };
  const german: SiteSeed = { code: 'HH', company: 'Own GmbH', country: 'DE' };

  it.each([
    ['the mistaken company came first', [mistaken, german], 'HH'],
    ['the mistaken company came second', [german, mistaken], 'HH'],
    ['MAIN is the only site', [mistaken], 'MAIN'],
    [
      'MAIN shares its company with a later site',
      [mistaken, { ...mistaken, code: 'GRZ' }],
      'MAIN',
    ],
  ])('%s', async (_case, sites, expected) => {
    await expect(markedCode(sites)).resolves.toEqual([expected]);
  });
});
