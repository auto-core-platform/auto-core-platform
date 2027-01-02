import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  executeCreateWorkshopOrder,
  assertNoPickerlOrderAtOtherSite,
  findPickerlDuplicate,
  resolveCreateSiteId,
  validateCreateOrderInput,
} from './workshop-intake-create.helpers.js';
import { resolveCreateAdvisors } from './workshop-service-advisor.js';
import {
  LIVE_ORDER_STATUSES,
  ORDER_WITH_RELATIONS,
} from './workshop-intake-query.helpers.js';

// AUT-2479: an order needs a customer with names and address.
const COMPLETE_CUSTOMER = {
  id: 'c-1',
  type: 'PRIVATE',
  first_name: 'Max',
  last_name: 'Muster',
  address_street: 'Hauptstraße 1',
  address_zip: '1010',
  address_city: 'Wien',
  address_country: 'AT',
};

const existingOrder = { id: 'wo-7', order_number: 'WO-2026-0007' };

const pickerlDto = {
  vehicleId: 'v-1',
  customerId: 'c-1',
  odometer: 52000,
  fuelLevel: 40,
  createPickerlTask: true,
} as any;

const plainDto = {
  vehicleId: 'v-1',
  customerId: 'c-1',
  odometer: 52000,
  fuelLevel: 40,
} as any;

function buildServices(role = 'ADMIN') {
  return {
    prisma: {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ id: 'v-1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      customer: {
        findFirst: jest.fn().mockResolvedValue(COMPLETE_CUSTOMER),
      },
      workshopOrder: { findFirst: jest.fn().mockResolvedValue(null) },
      employee: { findFirst: jest.fn().mockResolvedValue(null) },
      vehicleParty: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
    },
    tenantContext: {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
    },
    siteContext: {
      getSiteId: jest.fn().mockResolvedValue('site-1'),
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
    },
    scheduleService: {},
    domainEventStore: { appendInTx: jest.fn() },
    requestContext: { getTraceId: jest.fn().mockReturnValue(undefined) },
  } as any;
}

describe('resolveCreateSiteId', () => {
  it('uses the active site when no site was simulated', () => {
    expect(resolveCreateSiteId('site-1')).toBe('site-1');
  });

  it('uses the simulated site when it is the active site', () => {
    expect(resolveCreateSiteId('site-1', 'site-1')).toBe('site-1');
  });

  it('rejects a simulated site that is not the active site', () => {
    expect(() => resolveCreateSiteId('site-2', 'site-1')).toThrow(
      UnprocessableEntityException,
    );
  });
});

describe('findPickerlDuplicate', () => {
  it('skips the lookup when the order does not request a §57a task', async () => {
    const services = buildServices();

    await expect(
      findPickerlDuplicate(services.prisma, 'tenant-1', 'site-1', plainDto),
    ).resolves.toBeNull();
    expect(services.prisma.workshopOrder.findFirst).not.toHaveBeenCalled();
  });

  it('returns the live order on the vehicle that already carries the §57a task', async () => {
    const services = buildServices();
    services.prisma.workshopOrder.findFirst.mockResolvedValueOnce(
      existingOrder,
    );

    await expect(
      findPickerlDuplicate(services.prisma, 'tenant-1', 'site-1', pickerlDto),
    ).resolves.toBe(existingOrder);
    expect(services.prisma.workshopOrder.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        vehicle_id: 'v-1',
        status: { in: LIVE_ORDER_STATUSES },
        inspections: {
          some: {
            inspection_template: {
              tenant_id: 'tenant-1',
              code: 'PICKERL_57A_PREP',
            },
          },
        },
      },
      include: ORDER_WITH_RELATIONS,
    });
  });
});

describe('executeCreateWorkshopOrder §57a handling', () => {
  it('returns the live §57a order instead of opening a transaction', async () => {
    const services = buildServices();
    services.prisma.workshopOrder.findFirst.mockResolvedValueOnce(
      existingOrder,
    );

    await expect(
      executeCreateWorkshopOrder(services, pickerlDto, jest.fn()),
    ).resolves.toBe(existingOrder);
    expect(services.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects §57a requests from roles other than OWNER, ADMIN and SALES before reading the vehicle', async () => {
    const services = buildServices('TECH');

    await expect(
      executeCreateWorkshopOrder(services, pickerlDto, jest.fn()),
    ).rejects.toThrow(ForbiddenException);
    expect(services.prisma.vehicle.findFirst).not.toHaveBeenCalled();
  });

  it('returns the §57a order a concurrent request created when the transaction conflicts', async () => {
    const services = buildServices();
    services.prisma.workshopOrder.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existingOrder);
    services.prisma.$transaction.mockRejectedValueOnce(
      new ConflictException('Vehicle already has active order'),
    );

    await expect(
      executeCreateWorkshopOrder(services, pickerlDto, jest.fn()),
    ).resolves.toBe(existingOrder);
    expect(services.prisma.workshopOrder.findFirst).toHaveBeenCalledTimes(2);
  });

  it('rethrows a transaction conflict when no §57a order exists to recover', async () => {
    const services = buildServices();
    services.prisma.$transaction.mockRejectedValueOnce(
      new ConflictException('Vehicle already has active order'),
    );

    await expect(
      executeCreateWorkshopOrder(services, pickerlDto, jest.fn()),
    ).rejects.toThrow(ConflictException);
  });

  it('does not look for a duplicate after a non-conflict transaction error', async () => {
    const services = buildServices();
    services.prisma.$transaction.mockRejectedValueOnce(
      new Error('connection lost'),
    );

    await expect(
      executeCreateWorkshopOrder(services, pickerlDto, jest.fn()),
    ).rejects.toThrow('connection lost');
    expect(services.prisma.workshopOrder.findFirst).toHaveBeenCalledTimes(1);
  });

  it('does not look up §57a duplicates for a plain order that hits a conflict', async () => {
    const services = buildServices();
    services.prisma.$transaction.mockRejectedValueOnce(
      new ConflictException('Vehicle already has active order'),
    );

    await expect(
      executeCreateWorkshopOrder(services, plainDto, jest.fn()),
    ).rejects.toThrow(ConflictException);
    expect(services.prisma.workshopOrder.findFirst).not.toHaveBeenCalled();
  });
});

describe('service adviser of a created order (AUT-4906)', () => {
  /** The employee the caller is linked to; the lookup asks for a service adviser with `role`. */
  function signedInAs(employeeRole: string) {
    const services = buildServices();
    services.tenantContext.getAuthenticatedUser.mockReturnValue({
      role: 'ADMIN',
      userId: 'u-1',
      email: 'eva@example.com',
    });
    services.prisma.employee = {
      findFirst: jest.fn(({ where }: { where: { role?: string } }) =>
        Promise.resolve(
          where.role === undefined || where.role === employeeRole
            ? { id: 'emp-1' }
            : null,
        ),
      ),
    };
    return services;
  }

  it.each([
    ['a receiving service adviser', 'SERVICE_ADVISOR', false, 'emp-1'],
    ['a receiving mechanic', 'MECHANIC', false, null],
    ['an appointment', 'SERVICE_ADVISOR', true, null],
  ])(
    '%s: the creator is stored, a taken-over appointment gets %s/%s -> %s',
    async (_case, employeeRole, isScheduled, receivingAdvisorId) => {
      await expect(
        resolveCreateAdvisors(
          signedInAs(employeeRole),
          'tenant-1',
          isScheduled,
        ),
      ).resolves.toEqual({ serviceAdvisorId: 'emp-1', receivingAdvisorId });
    },
  );

  it('stores nobody for a user without an employee', async () => {
    const services = signedInAs('MECHANIC');
    services.prisma.employee.findFirst.mockResolvedValue(null);

    await expect(
      resolveCreateAdvisors(services, 'tenant-1', false),
    ).resolves.toEqual({ serviceAdvisorId: null, receivingAdvisorId: null });
  });
});

describe('executeCreateWorkshopOrder customer block_level (AUT-639)', () => {
  it('rejects order creation when customer has block_level = ALL without override', async () => {
    const services = buildServices('ADMIN');
    services.prisma.customer.findFirst.mockResolvedValue({
      ...COMPLETE_CUSTOMER,
      block_level: 'ALL',
      block_reason: 'Zahlungsverzug',
    });

    await expect(
      executeCreateWorkshopOrder(services, plainDto, jest.fn()),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'CUSTOMER_BLOCKED_ORDERS' },
    });
    expect(services.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('allows order creation when customer has block_level = INVOICING', async () => {
    const services = buildServices('ADMIN');
    services.prisma.customer.findFirst.mockResolvedValue({
      ...COMPLETE_CUSTOMER,
      block_level: 'INVOICING',
      block_reason: 'Offene Rechnung',
    });
    services.prisma.$transaction.mockResolvedValueOnce({ id: 'wo-1' });

    await expect(
      executeCreateWorkshopOrder(services, plainDto, jest.fn()),
    ).resolves.toEqual({ id: 'wo-1' });
  });

  it('rejects override with 403 for non-OWNER role', async () => {
    const services = buildServices('ADMIN');
    services.prisma.customer.findFirst.mockResolvedValue({
      ...COMPLETE_CUSTOMER,
      block_level: 'ALL',
      block_reason: 'Zahlungsverzug',
    });

    await expect(
      executeCreateWorkshopOrder(
        services,
        {
          ...plainDto,
          overrideCustomerBlock: true,
          blockOverrideReason: 'Ausnahme',
        },
        jest.fn(),
      ),
    ).rejects.toMatchObject({
      status: 403,
      response: { code: 'CUSTOMER_BLOCK_OVERRIDE_FORBIDDEN' },
    });
  });

  it('allows OWNER override with reason and writes an audit entry', async () => {
    const services = buildServices('OWNER');
    services.tenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'owner-1',
      role: 'OWNER',
    });
    services.auditService = {
      recordTenantMutation: jest.fn().mockResolvedValue(undefined),
    };
    services.prisma.customer.findFirst.mockResolvedValue({
      ...COMPLETE_CUSTOMER,
      block_level: 'ALL',
      block_reason: 'Zahlungsverzug',
    });
    services.prisma.$queryRaw = jest
      .fn()
      .mockResolvedValue([{ id: 'site-1', is_active: true }]);
    services.prisma.workshopOrder.findMany = jest.fn().mockResolvedValue([]);
    services.prisma.workshopOrder.create = jest
      .fn()
      .mockResolvedValue({ id: 'wo-99' });
    services.prisma.$transaction.mockImplementation(
      async (fn: (tx: unknown) => Promise<unknown>) => fn(services.prisma),
    );

    await expect(
      executeCreateWorkshopOrder(
        services,
        {
          ...plainDto,
          overrideCustomerBlock: true,
          blockOverrideReason: 'Barzahlung vereinbart',
        },
        jest.fn().mockResolvedValue('WO-99'),
      ),
    ).resolves.toMatchObject({ id: 'wo-99' });
    // AUT-1960: the acceptance carries the odometer over to the vehicle, tenant-scoped.
    expect(services.prisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: { id: 'v-1', tenant_id: 'tenant-1' },
      data: { mileage: 52000 },
    });
    expect(services.auditService.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'WorkshopOrder',
        entityId: 'wo-99',
        action: 'CREATE',
        actorUserId: 'owner-1',
        source: 'customer_block_override',
        after: expect.objectContaining({
          customer_id: 'c-1',
          block_level: 'ALL',
          override_reason: 'Barzahlung vereinbart',
        }),
      }),
      services.prisma,
    );
  });

  it('audits an OWNER override that returns the existing §57a order', async () => {
    const services = buildServices('OWNER');
    services.tenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'owner-1',
      role: 'OWNER',
    });
    services.auditService = {
      recordTenantMutation: jest.fn().mockResolvedValue(undefined),
    };
    services.prisma.customer.findFirst.mockResolvedValue({
      ...COMPLETE_CUSTOMER,
      block_level: 'ALL',
      block_reason: 'Zahlungsverzug',
    });
    services.prisma.workshopOrder.findFirst.mockResolvedValueOnce(
      existingOrder,
    );

    await expect(
      executeCreateWorkshopOrder(
        services,
        {
          ...pickerlDto,
          overrideCustomerBlock: true,
          blockOverrideReason: 'Barzahlung vereinbart',
        },
        jest.fn(),
      ),
    ).resolves.toBe(existingOrder);
    expect(services.prisma.$transaction).not.toHaveBeenCalled();
    expect(services.auditService.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'WorkshopOrder',
        entityId: 'wo-7',
        actorUserId: 'owner-1',
        source: 'customer_block_override',
        after: expect.objectContaining({
          override_reason: 'Barzahlung vereinbart',
        }),
      }),
      undefined,
    );
  });

  it('audits an OWNER override when a conflicting §57a create returns the existing order', async () => {
    const services = buildServices('OWNER');
    services.tenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'owner-1',
      role: 'OWNER',
    });
    services.auditService = {
      recordTenantMutation: jest.fn().mockResolvedValue(undefined),
    };
    services.prisma.customer.findFirst.mockResolvedValue({
      ...COMPLETE_CUSTOMER,
      block_level: 'ALL',
      block_reason: 'Zahlungsverzug',
    });
    services.prisma.workshopOrder.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existingOrder);
    services.prisma.$transaction.mockRejectedValueOnce(
      new ConflictException('Vehicle already has active order'),
    );

    await expect(
      executeCreateWorkshopOrder(
        services,
        {
          ...pickerlDto,
          overrideCustomerBlock: true,
          blockOverrideReason: 'Barzahlung vereinbart',
        },
        jest.fn(),
      ),
    ).resolves.toBe(existingOrder);
    expect(services.auditService.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'wo-7',
        actorUserId: 'owner-1',
        source: 'customer_block_override',
      }),
      undefined,
    );
  });
});

describe('executeCreateWorkshopOrder §57a order at another site', () => {
  const otherSiteOrder = {
    id: 'wo-11',
    order_number: 'WO-2026-0011',
    site: { name: 'Wien' },
  };

  function servicesWithOtherSite(found: unknown) {
    const services = buildServices();
    services.siteContext.listAuthorizedSiteIds.mockResolvedValue([
      'site-1',
      'site-2',
    ]);
    services.prisma.workshopOrder.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(found);
    return services;
  }

  it('rejects creating a second §57a order without confirmation and names the existing order and site', async () => {
    const services = servicesWithOtherSite(otherSiteOrder);

    await expect(
      executeCreateWorkshopOrder(services, pickerlDto, jest.fn()),
    ).rejects.toMatchObject({
      response: {
        code: 'PICKERL_ORDER_AT_OTHER_SITE',
        orderId: 'wo-11',
        orderNumber: 'WO-2026-0011',
        siteName: 'Wien',
      },
    });
    expect(services.prisma.$transaction).not.toHaveBeenCalled();
    expect(services.prisma.workshopOrder.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: { in: ['site-2'] },
          vehicle_id: 'v-1',
        }),
      }),
    );
  });

  it.each([
    ['the order was confirmed', true, ['site-1', 'site-2']],
    ['the caller has only the active site', undefined, ['site-1']],
  ])(
    'skips the other-site lookup and creates the order when %s',
    async (_label, confirm, authorizedSiteIds) => {
      const services = buildServices();
      services.siteContext.listAuthorizedSiteIds.mockResolvedValue(
        authorizedSiteIds,
      );
      services.prisma.workshopOrder.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValue(otherSiteOrder);
      services.prisma.$transaction.mockRejectedValueOnce(new Error('stop'));

      await expect(
        executeCreateWorkshopOrder(
          services,
          { ...pickerlDto, confirmPickerlOtherSite: confirm },
          jest.fn(),
        ),
      ).rejects.toThrow('stop');
      expect(services.prisma.$transaction).toHaveBeenCalledTimes(1);
      // Only the same-site duplicate lookup ran; the other-site query was skipped.
      expect(services.prisma.workshopOrder.findFirst).toHaveBeenCalledTimes(1);
    },
  );
});

describe('executeCreateWorkshopOrder incomplete customer identity (AUT-2479)', () => {
  it.each([
    [
      'no address',
      { address_street: null, address_zip: '', address_city: null },
      ['address_street', 'address_zip', 'address_city'],
    ],
    ['only a first name', { last_name: '' }, ['last_name']],
  ])(
    'rejects an order for a customer with %s and opens no transaction',
    async (_label, patch, missingFields) => {
      const services = buildServices('ADMIN');
      services.prisma.customer.findFirst.mockResolvedValue({
        ...COMPLETE_CUSTOMER,
        ...patch,
      });

      await expect(
        executeCreateWorkshopOrder(services, plainDto, jest.fn()),
      ).rejects.toMatchObject({
        status: 422,
        response: { code: 'CUSTOMER_IDENTITY_INCOMPLETE', missingFields },
      });
      expect(services.prisma.$transaction).not.toHaveBeenCalled();
    },
  );
});

describe('executeCreateWorkshopOrder taking over an appointment (AUT-4623)', () => {
  const takeOver = async (billToCustomerId?: string | null) => {
    const services = buildServices();
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const deletePrinted = jest.fn().mockResolvedValue({ count: 0 });
    const tx = {
      workshopRepairOrder: { deleteMany: deletePrinted },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'site-1', is_active: true }]),
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({ mileage: 100 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      workshopTask: { findMany: jest.fn().mockResolvedValue([]) },
      workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
      customer: { findFirst: jest.fn().mockResolvedValue(null) },
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([{ id: 'wo-7' }]),
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'wo-7', bill_to_customer_id: 'leasing-1' }),
        updateMany,
      },
    };
    services.prisma.$transaction.mockImplementation(
      async (work: (client: unknown) => unknown) => work(tx),
    );
    const order = await executeCreateWorkshopOrder(
      services,
      { ...plainDto, scheduledOrderId: 'wo-7', billToCustomerId },
      jest.fn(),
    );
    return { order, updateMany, deletePrinted };
  };

  it('names no source when the appointment keeps its payer', async () => {
    const { order, updateMany, deletePrinted } = await takeOver();

    expect(deletePrinted).not.toHaveBeenCalled();

    expect(order).not.toHaveProperty('bill_to_source');
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('applies a payer named in the request', async () => {
    const { order, updateMany, deletePrinted } = await takeOver(null);

    expect(deletePrinted).toHaveBeenCalledTimes(1);

    expect(order.bill_to_source).toBe('EXPLICIT');
    expect(updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ bill_to_customer_id: null }),
      }),
    );
  });
});

describe('§57a ticked at intake (AUT-3922)', () => {
  const intakeDto = { ...pickerlDto, pickerlWithIntake: true };

  it.each(['odometer', 'fuelLevel'])('still requires %s', (field) => {
    expect(() =>
      validateCreateOrderInput({ ...intakeDto, [field]: undefined }, false),
    ).toThrow(BadRequestException);
  });

  it('never answers with an existing order instead of taking the car in', async () => {
    const services = buildServices();

    await expect(
      findPickerlDuplicate(services.prisma, 'tenant-1', 'site-1', intakeDto),
    ).resolves.toBeNull();
    expect(services.prisma.workshopOrder.findFirst).not.toHaveBeenCalled();
  });

  it('does not ask to confirm a §57a order at another site', async () => {
    const services = buildServices();

    await assertNoPickerlOrderAtOtherSite(
      services,
      'tenant-1',
      'site-1',
      intakeDto,
    );
    expect(services.siteContext.listAuthorizedSiteIds).not.toHaveBeenCalled();
  });

  it('refuses the tick for a role that may not create §57a orders', async () => {
    await expect(
      executeCreateWorkshopOrder(buildServices('TECH'), intakeDto, jest.fn()),
    ).rejects.toThrow(ForbiddenException);
  });
});
