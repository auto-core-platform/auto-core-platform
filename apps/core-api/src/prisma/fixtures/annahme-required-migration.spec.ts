import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ANNAHME_ITEM_CODES } from './annahme-check-inspection-template.fixture.js';

const MIGRATION = new URL(
  '../../../prisma/migrations/20261214130000_aut2481_annahme_items_required/migration.sql',
  import.meta.url,
);

describe('AUT-2481 migration: Annahme items required for existing tenants', () => {
  const sql = readFileSync(MIGRATION, 'utf8');

  it('sets is_required = TRUE on the ANNAHME_CHECK v1 items of every tenant', () => {
    expect(sql).toContain('SET "is_required" = TRUE');
    expect(sql).toContain(`template."code" = 'ANNAHME_CHECK'`);
    expect(sql).toContain('template."version" = 1');
    expect(sql).not.toMatch(/tenant_id" = '/);
  });

  it('covers exactly the 8 standard item codes the fixture seeds', () => {
    const listed = [...sql.matchAll(/'([A-Z_]+)'/g)]
      .map((match) => match[1])
      .filter((code) => (ANNAHME_ITEM_CODES as readonly string[]).includes(code));
    expect(new Set(listed)).toEqual(new Set(ANNAHME_ITEM_CODES));
    expect(ANNAHME_ITEM_CODES).toHaveLength(8);
  });
});
