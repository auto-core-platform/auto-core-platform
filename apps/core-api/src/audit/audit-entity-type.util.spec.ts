import {
  auditEntityTypeSpellings,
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
