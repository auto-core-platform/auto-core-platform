import { CustomFieldType } from '@prisma/client';
import { parseSearchQuery } from '../search-query.parser.js';
import type { SearchContext } from '../search.types.js';
import { CustomerSearchProvider } from './customer-search.provider.js';

const FLEET = {
  key: 'flotte',
  label: 'Flotte',
  type: CustomFieldType.TEXT,
  options: null,
  archived: false,
  searchable: true,
};

function setup() {
  const prisma = {
    customFieldDefinition: { findMany: jest.fn().mockResolvedValue([FLEET]) },
    externalIdMapping: { findMany: jest.fn().mockResolvedValue([]) },
    customer: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'c1',
          first_name: 'Erika',
          last_name: 'Musterfrau',
          company_name: null,
          custom_fields: { flotte: 'Fuhrpark West' },
        },
      ]),
    },
  };
  return { prisma, provider: new CustomerSearchProvider(prisma as never) };
}

const context = (role: string) =>
  ({
    tenantId: 't-1',
    role,
    limit: 5,
    query: parseSearchQuery('Fuhrpark West'),
  }) as SearchContext;

describe('CustomerSearchProvider custom fields (AUT-3527)', () => {
  it('searches marked fields in the tenant and names the matching one', async () => {
    const { prisma, provider } = setup();

    const results = await provider.search(context('SALES'));

    expect(results[0].subtitle).toBe('Flotte: Fuhrpark West');
    expect(
      prisma.customFieldDefinition.findMany.mock.calls[0][0].where,
    ).toMatchObject({
      tenant_id: 't-1',
      entity: 'CUSTOMER',
      archived: false,
      searchable: true,
    });
    expect(JSON.stringify(prisma.customer.findMany.mock.calls)).toContain(
      '"path":["flotte"]',
    );
  });

  it('WHEN the role is TECH THEN custom fields are neither searched nor selected', async () => {
    const { prisma, provider } = setup();

    await provider.search(context('TECH'));

    expect(prisma.customFieldDefinition.findMany).not.toHaveBeenCalled();
    expect(JSON.stringify(prisma.customer.findMany.mock.calls)).not.toContain(
      'custom_fields',
    );
  });
});
