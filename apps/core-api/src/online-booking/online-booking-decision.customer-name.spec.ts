import { describe, expect, it, vi } from 'vitest';
import { OnlineBookingDecisionService } from './online-booking-decision.service.js';

const NOW = new Date('2026-12-10T10:00:00Z');

function heldRow(customer_name: string) {
  return {
    id: 'r-1',
    customer_name,
    email_normalized: 'a@example.com',
    phone: null,
    plate_normalized: 'W777LH',
    bay_id: 'bay-1',
    scheduled_start_at: new Date('2026-12-14T08:00:00Z'),
    scheduled_end_at: new Date('2026-12-14T09:00:00Z'),
  };
}

function setup(customerName: string, requestEmail = 'a@example.com') {
  const tx = {
    site: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
    },
    user: { findFirst: vi.fn().mockResolvedValue({ id: 'db-u-1' }) },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 's-1', is_active: true }]),
    workshopBookingRequest: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: vi.fn().mockResolvedValue({
        ...heldRow(customerName),
        email_normalized: requestEmail,
      }),
    },
    customer: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({ id: 'cust-new' }),
    },
    vehicle: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
    },
    workshopOrder: { create: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const service = new OnlineBookingDecisionService(
    prisma as never,
    {
      getTenantId: () => Promise.resolve('t-1'),
      getAuthenticatedUser: () => ({ userId: 'u-1' }),
    } as never,
    { getSiteId: () => Promise.resolve('s-1') } as never,
    {} as never,
    {} as never,
    {} as never,
    { recordTenantMutation: vi.fn() } as never,
  );
  return { service, tx };
}

describe('OnlineBookingDecisionService.accept customer name rule (AUT-2229)', () => {
  it.each(['   ', ''])(
    'rejects a blank requester name %j with CUSTOMER_NAME_REQUIRED and creates no customer, vehicle or order',
    async (name) => {
      const { service, tx } = setup(name);
      await expect(
        service.accept('r-1', { createCustomer: true }, NOW),
      ).rejects.toMatchObject({ response: { code: 'CUSTOMER_NAME_REQUIRED' } });
      expect(tx.customer.create).not.toHaveBeenCalled();
      expect(tx.vehicle.create).not.toHaveBeenCalled();
      expect(tx.workshopOrder.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['Schmidt', {}, { first_name: '', last_name: 'Schmidt', type: 'PRIVATE' }],
    [
      'Maria Anna Huber',
      {},
      { first_name: 'Maria Anna', last_name: 'Huber', type: 'PRIVATE' },
    ],
    [
      'Schmidt Bau GmbH',
      { newCustomerCompany: true },
      {
        first_name: '',
        last_name: '',
        type: 'COMPANY',
        company_name: 'Schmidt Bau GmbH',
      },
    ],
  ])(
    'creates the new customer from %j without a "-" placeholder',
    async (name, flags, expected) => {
      const { service, tx } = setup(name);
      await service
        .accept('r-1', { createCustomer: true, ...flags }, NOW)
        .catch(() => undefined);
      expect(tx.customer.create).toHaveBeenCalledTimes(1);
      const data = tx.customer.create.mock.calls[0][0].data;
      expect(data).toMatchObject(expected);
      expect(data.last_name).not.toBe('-');
    },
  );
});

describe('OnlineBookingDecisionService.accept company country (AUT-4404)', () => {
  it.each(['AT', 'DE'])(
    'creates the new customer in the company country %s',
    async (country) => {
      const { service, tx } = setup('Schmidt');
      tx.site.findFirst.mockResolvedValue({
        legal_entity: { country_iso: country },
      });
      await service
        .accept('r-1', { createCustomer: true }, NOW)
        .catch(() => undefined);
      expect(tx.customer.create.mock.calls[0][0].data).toMatchObject({
        address_country: country,
      });
    },
  );
});

describe('OnlineBookingDecisionService.accept email case (AUT-2370)', () => {
  it('reuses the customer whose stored email differs only in case and creates no duplicate', async () => {
    const { service, tx } = setup('Max Muster', 'max@example.at');
    tx.customer.findMany.mockResolvedValue([
      { id: 'cust-existing', first_name: 'Max', last_name: 'Muster' },
    ]);
    await service.accept('r-1', {}, NOW).catch(() => undefined);
    expect(tx.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 't-1',
          email: { equals: 'max@example.at', mode: 'insensitive' },
        },
      }),
    );
    expect(tx.customer.create).not.toHaveBeenCalled();
  });
});

describe('OnlineBookingDecisionService.accept corrected values (AUT-3807)', () => {
  it('creates customer and vehicle with the corrected values in the tenant', async () => {
    const { service, tx } = setup('Erika Mustr');
    tx.vehicle.create.mockRejectedValue(new Error('stop'));
    await service
      .accept(
        'r-1',
        {
          createCustomer: true,
          newCustomer: {
            lastName: 'Muster',
            phone: '0660 222222',
            email: 'muster@example.com',
          },
          newVehicle: { plate: 'g 99 xy' },
        },
        NOW,
      )
      .catch(() => undefined);
    expect(tx.customer.create.mock.calls[0][0].data).toMatchObject({
      tenant_id: 't-1',
      first_name: 'Erika',
      last_name: 'Muster',
      phone: '0660 222222',
      email: 'muster@example.com',
    });
    expect(tx.vehicle.create.mock.calls[0][0].data).toMatchObject({
      tenant_id: 't-1',
      plate: 'G 99 XY',
      plate_normalized: 'G99XY',
    });
    expect(tx.vehicle.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't-1',
          plate_normalized: 'G99XY',
        }),
      }),
    );
  });

  it('refuses a corrected name that is blank with CUSTOMER_NAME_REQUIRED', async () => {
    const { service, tx } = setup('Erika Muster');
    await expect(
      service.accept(
        'r-1',
        { createCustomer: true, newCustomer: { firstName: '', lastName: '' } },
        NOW,
      ),
    ).rejects.toMatchObject({ response: { code: 'CUSTOMER_NAME_REQUIRED' } });
    expect(tx.customer.create).not.toHaveBeenCalled();
  });
});

describe('OnlineBookingDecisionService.accept new customer on a known e-mail (AUT-3779)', () => {
  it('creates the new person with the shared e-mail instead of taking the match', async () => {
    const { service, tx } = setup('Petra Mustermann', 'max@example.at');
    Object.assign(tx, {
      auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    });
    tx.customer.findMany.mockResolvedValue([
      { id: 'cust-max', first_name: 'Max', last_name: 'Mustermann' },
    ]);
    await service
      .accept('r-1', { createCustomer: true }, NOW)
      .catch(() => undefined);
    expect(tx.customer.create).toHaveBeenCalledTimes(1);
    expect(tx.customer.create.mock.calls[0][0].data).toMatchObject({
      tenant_id: 't-1',
      first_name: 'Petra',
      last_name: 'Mustermann',
      email: 'max@example.at',
    });
  });

  it('keeps the e-mail match when staff did not choose a new customer', async () => {
    const { service, tx } = setup('Petra Mustermann', 'max@example.at');
    Object.assign(tx, {
      auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    });
    tx.customer.findMany.mockResolvedValue([
      { id: 'cust-max', first_name: 'Max', last_name: 'Mustermann' },
    ]);
    await service.accept('r-1', {}, NOW).catch(() => undefined);
    expect(tx.customer.create).not.toHaveBeenCalled();
  });
});
