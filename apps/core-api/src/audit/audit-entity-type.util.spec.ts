import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUDIT_ENTITY_TYPE_ALIASES,
  auditEntityTypeSpellings,
  canonicalAuditEntityType,
  canonicalAuditEntityTypes,
} from './audit-entity-type.util.js';

describe('audit entity type spellings', () => {
  it.each([
    ['CatalogItem', ['CatalogItem', 'CATALOG_ITEM']],
    ['CATALOG_ITEM', ['CatalogItem', 'CATALOG_ITEM']],
    ['TYRE_SET', ['TyreSet', 'TYRE_SET']],
    ['VehicleParty', ['VehicleParty', 'VEHICLE_PARTY']],
    ['Customer', ['Customer', 'CUSTOMER']],
    ['VEHICLE', ['Vehicle', 'VEHICLE']],
    ['TenantApiKey', ['TenantApiKey']],
  ])('filtering %s matches %j', (type, spellings) => {
    expect(auditEntityTypeSpellings(type)).toEqual(spellings);
  });

  it('lists one option per type', () => {
    expect(
      canonicalAuditEntityTypes([
        'CATALOG_ITEM',
        'CatalogItem',
        'CUSTOMER',
        'Invoice',
      ]),
    ).toEqual(['CatalogItem', 'Customer', 'Invoice']);
  });
});

describe('audit type filter labels (AUT-2621)', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
  const labels = (lang: 'de' | 'en') =>
    (
      JSON.parse(
        readFileSync(join(root, `locales/${lang}/settings.json`), 'utf8'),
      ) as { auditLogs: { entityTypes: Record<string, string> } }
    ).auditLogs.entityTypes;

  it.each(['de', 'en'] as const)(
    'every canonical type has a %s label, so the filter never shows a raw name',
    (lang) => {
      const canonical = new Set(
        AUDIT_ENTITY_TYPE_ALIASES.map(canonicalAuditEntityType),
      );
      const missing = [...canonical].filter((type) => !labels(lang)[type]);
      expect(missing).toEqual([]);
    },
  );
});
