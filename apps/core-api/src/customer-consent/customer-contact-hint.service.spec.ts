import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TenantMemberRole } from '@prisma/client';
import { CustomerContactHintService } from './customer-contact-hint.service.js';

const tenantId = 'tenant-1';

type Customer = {
  id: string;
  block_level: string;
  block_reason: string | null;
  legacy_restricted_at: Date | null;
  custom_fields: unknown;
};

function customer(overrides: Partial<Customer> = {}): Customer {
  return {
    id: 'c-1',
    block_level: 'NONE',
    block_reason: null,
    legacy_restricted_at: null,
    custom_fields: null,
    ...overrides,
  };
}

describe('CustomerContactHintService', () => {
  const findCustomers = jest.fn<(args: object) => Promise<Customer[]>>();
  const findStates =
    jest.fn<
      (args: object) => Promise<
        Array<{ customer_id: string; controller_legal_entity_id: string }>
      >
    >();
  const findSite =
    jest.fn<(args: object) => Promise<{ legal_entity_id: string } | null>>();
  const getAuthenticatedUser = jest.fn<() => object | null>();
  const service = new CustomerContactHintService(
    {
      customer: { findMany: findCustomers },
      customerCommunicationState: { findMany: findStates },
      site: { findFirst: findSite },
    } as never,
    { getAuthenticatedUser } as never,
  );
  const rows = [{ customerId: 'c-1', siteId: 'site-1' }];

  beforeEach(() => {
    jest.clearAllMocks();
    findCustomers.mockResolvedValue([customer()]);
    findStates.mockResolvedValue([]);
    findSite.mockResolvedValue({ legal_entity_id: 'le-1' });
    getAuthenticatedUser.mockReturnValue({ role: TenantMemberRole.ADMIN });
  });

  it('returns the block with its reason for a reader of customer data, tenant-scoped', async () => {
    findCustomers.mockResolvedValue([
      customer({ block_level: 'ALL', block_reason: 'Zahlungsausfall' }),
    ]);

    await expect(service.loadHints(tenantId, rows)).resolves.toEqual([
      {
        block_level: 'ALL',
        block_reason: 'Zahlungsausfall',
        do_not_contact: false,
      },
    ]);
    expect(findCustomers.mock.calls[0][0]).toMatchObject({
      where: { tenant_id: tenantId, id: { in: ['c-1'] } },
    });
    expect(findStates.mock.calls[0][0]).toMatchObject({
      where: { tenant_id: tenantId },
    });
  });

  it('keeps the reason from a caller without customer.read', async () => {
    getAuthenticatedUser.mockReturnValue(null);
    findCustomers.mockResolvedValue([
      customer({ block_level: 'ALL', block_reason: 'Zahlungsausfall' }),
    ]);

    const [hint] = await service.loadHints(tenantId, rows);

    expect(hint).toMatchObject({ block_level: 'ALL', block_reason: null });
  });

  it.each<[string, Partial<Customer>]>([
    ['restricted processing', { legacy_restricted_at: new Date() }],
    ['privacy objection', { custom_fields: { privacy_objection: true } }],
    ['advertising block', { custom_fields: { mail_stop: true } }],
  ])('bans contact after %s', async (_name, overrides) => {
    findCustomers.mockResolvedValue([customer(overrides)]);

    const [hint] = await service.loadHints(tenantId, rows);

    expect(hint?.do_not_contact).toBe(true);
  });

  it.each<[string, string | null, boolean]>([
    ['the calling company', 'le-1', true],
    ['another company', 'le-2', false],
  ])(
    'counts a restriction of %s only for that company',
    async (_name, company, banned) => {
      findStates.mockResolvedValue([
        { customer_id: 'c-1', controller_legal_entity_id: company ?? '' },
      ]);

      const [hint] = await service.loadHints(tenantId, rows);

      expect(hint?.do_not_contact).toBe(banned);
    },
  );

  it('counts every company when the site names none', async () => {
    findStates.mockResolvedValue([
      { customer_id: 'c-1', controller_legal_entity_id: 'le-2' },
    ]);

    const [hint] = await service.loadHints(tenantId, [
      { customerId: 'c-1', siteId: null },
    ]);

    expect(hint?.do_not_contact).toBe(true);
    expect(findSite).not.toHaveBeenCalled();
  });

  it('gives null without a customer and asks nothing', async () => {
    await expect(
      service.loadHints(tenantId, [{ customerId: null, siteId: 'site-1' }]),
    ).resolves.toEqual([null]);
    expect(findCustomers).not.toHaveBeenCalled();
  });

  it('gives null for a customer the tenant does not have', async () => {
    findCustomers.mockResolvedValue([]);

    await expect(service.loadHints(tenantId, rows)).resolves.toEqual([null]);
  });
});
