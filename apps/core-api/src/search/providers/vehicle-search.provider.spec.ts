import { VehicleSearchProvider } from './vehicle-search.provider.js';
import { parseSearchQuery } from '../search-query.parser.js';
import type { SearchContext } from '../search.types.js';

function setup(definitions: unknown[]) {
  const findMany = jest.fn().mockResolvedValue([]);
  const prisma = {
    customFieldDefinition: {
      findMany: jest.fn().mockResolvedValue(definitions),
    },
    vehicle: { findMany },
    externalEntityId: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const ctx = {
    tenantId: 'tenant-1',
    role: 'OWNER',
    authUser: null,
    query: parseSearchQuery('Brett 17'),
    limit: 5,
    getSiteScope: jest.fn(),
  } as unknown as SearchContext;
  return {
    provider: new VehicleSearchProvider(prisma as never),
    prisma,
    ctx,
    findMany,
  };
}

describe('VehicleSearchProvider custom fields (AUT-2191)', () => {
  it('scopes the definition lookup to the tenant and searchable fields and matches values', async () => {
    const { provider, prisma, ctx, findMany } = setup([
      {
        key: 'schluessel',
        type: 'TEXT',
        options: null,
        archived: false,
        searchable: true,
      },
    ]);
    await provider.search(ctx);
    expect(prisma.customFieldDefinition.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          entity: 'VEHICLE',
          searchable: true,
          tenant: { custom_fields_enabled: true },
        }),
      }),
    );
    const wheres = findMany.mock.calls.map(([args]) =>
      JSON.stringify(args.where),
    );
    expect(
      wheres.some(
        (w) =>
          w.includes('"path":["schluessel"]') &&
          w.includes('"tenant_id":"tenant-1"'),
      ),
    ).toBe(true);
  });

  it('does not add custom field clauses when no field is searchable', async () => {
    const { provider, ctx, findMany } = setup([]);
    await provider.search(ctx);
    const wheres = findMany.mock.calls.map(([args]) =>
      JSON.stringify(args.where),
    );
    expect(wheres.some((w) => w.includes('custom_fields'))).toBe(false);
  });
});
