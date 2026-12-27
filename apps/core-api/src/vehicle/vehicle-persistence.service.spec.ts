import { PrismaService } from '../prisma/prisma.service.js';
import { VehiclePersistenceService } from './vehicle-persistence.service.js';

describe('VehiclePersistenceService', () => {
  const tenantId = 'tenant-1';
  const siteId = 'site-1';
  let prisma: {
    vehicle: {
      create: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      updateMany: jest.Mock;
    };
    customer: { findFirst: jest.Mock; findMany: jest.Mock };
    externalIdMapping: { findMany: jest.Mock };
    workshopOrder: { findFirst: jest.Mock; findMany: jest.Mock };
    pickerlContactLog: { findMany: jest.Mock };
    pickerlHiddenVehicle: { findMany: jest.Mock };
  };
  let service: VehiclePersistenceService;

  beforeEach(() => {
    prisma = {
      vehicle: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        updateMany: jest.fn(),
      },
      customer: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      externalIdMapping: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: { findFirst: jest.fn(), findMany: jest.fn() },
      pickerlContactLog: { findMany: jest.fn() },
      pickerlHiddenVehicle: { findMany: jest.fn() },
    };
    service = new VehiclePersistenceService(prisma as unknown as PrismaService);
  });

  it('reads identity state only inside the tenant', async () => {
    prisma.vehicle.findFirst.mockResolvedValue(null);

    await expect(
      service.findIdentityForUpdate('vehicle-1', tenantId),
    ).resolves.toBeNull();

    expect(prisma.vehicle.findFirst).toHaveBeenCalledWith({
      where: { id: 'vehicle-1', tenant_id: tenantId },
      select: {
        id: true,
        vin: true,
        plate: true,
        identity_resolution_generation: true,
        identity_resolution_token: true,
      },
    });
  });

  it('checks customer existence only inside the tenant', async () => {
    prisma.customer.findFirst.mockResolvedValueOnce({ id: 'cust-1' });
    prisma.customer.findFirst.mockResolvedValueOnce(null);

    await expect(service.customerExists('cust-1', tenantId)).resolves.toBe(
      true,
    );
    await expect(service.customerExists('cust-2', tenantId)).resolves.toBe(
      false,
    );

    expect(prisma.customer.findFirst).toHaveBeenNthCalledWith(1, {
      where: { id: 'cust-1', tenant_id: tenantId },
      select: { id: true },
    });
  });

  describe('createVehicle', () => {
    const data = {
      make: 'Ford',
      model: 'Focus',
      year: 2021,
      tenant_id: tenantId,
    };

    function buildCreateTx() {
      const tx = {
        vehicle: {
          create: jest
            .fn()
            .mockResolvedValue({ id: 'vehicle-1', tenant_id: tenantId }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirst: jest.fn().mockResolvedValue({ customer_id: null }),
          findFirstOrThrow: jest
            .fn()
            .mockResolvedValue({ id: 'vehicle-1', customer: { id: 'cust-1' } }),
        },
        vehicleParty: {
          findMany: jest.fn().mockResolvedValue([]),
          create: jest
            .fn()
            .mockImplementation(({ data: party }) => ({ id: 'p-1', ...party })),
        },
        customer: { findFirst: jest.fn().mockResolvedValue({ id: 'cust-1' }) },
      };
      (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest
        .fn()
        .mockImplementation((fn: (client: unknown) => unknown) => fn(tx));
      return tx;
    }

    it('creates a vehicle without an owner in one write, with its customer relation included', async () => {
      const tx = buildCreateTx();

      await expect(service.createVehicle(data)).resolves.toEqual({
        id: 'vehicle-1',
        tenant_id: tenantId,
      });

      expect(tx.vehicle.create).toHaveBeenCalledWith({
        data,
        include: { customer: true },
      });
      expect(tx.vehicleParty.create).not.toHaveBeenCalled();
      expect(tx.vehicle.findFirstOrThrow).not.toHaveBeenCalled();
    });

    it('starts the OWNER and sets customer_id through the party writer, not in the create data', async () => {
      const tx = buildCreateTx();

      await expect(
        service.createVehicle({ ...data, customer_id: 'cust-1' }),
      ).resolves.toEqual({ id: 'vehicle-1', customer: { id: 'cust-1' } });

      expect(tx.vehicle.create.mock.calls[0][0].data).toMatchObject({
        tenant_id: tenantId,
      });
      expect(tx.vehicle.create.mock.calls[0][0].data).not.toHaveProperty(
        'customer_id',
      );
      expect(tx.vehicleParty.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          vehicle_id: 'vehicle-1',
          customer_id: 'cust-1',
          role: 'OWNER',
          source: 'MANUAL',
        }),
      });
      expect(tx.vehicle.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'vehicle-1', tenant_id: tenantId },
        data: { customer_id: 'cust-1' },
      });
    });
  });

  it('applies the identity guard and returns the matched row count', async () => {
    prisma.vehicle.updateMany.mockResolvedValue({ count: 0 });

    const count = await service.updateIfIdentityUnchanged(
      'vehicle-1',
      tenantId,
      {
        id: 'vehicle-1',
        vin: 'VIN-1',
        plate: 'PLATE-1',
        identity_resolution_generation: 'generation-1',
        identity_resolution_token: null,
      },
      { make: 'Ford' },
    );

    expect(count).toBe(0);
    expect(prisma.vehicle.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'vehicle-1',
        tenant_id: tenantId,
        vin: 'VIN-1',
        plate: 'PLATE-1',
        identity_resolution_generation: 'generation-1',
        identity_resolution_token: null,
      },
      data: { make: 'Ford' },
    });
  });

  it('never writes customer_id in the guarded update', async () => {
    prisma.vehicle.updateMany.mockResolvedValue({ count: 1 });

    await service.updateIfIdentityUnchanged(
      'vehicle-1',
      tenantId,
      { id: 'vehicle-1', vin: null, plate: null },
      { make: 'Ford', customer_id: 'cust-1' },
    );

    expect(prisma.vehicle.updateMany.mock.calls[0][0].data).toEqual({
      make: 'Ford',
    });
  });

  it('reports whether a vehicle still exists in the tenant', async () => {
    prisma.vehicle.findFirst.mockResolvedValueOnce({ id: 'vehicle-1' });
    prisma.vehicle.findFirst.mockResolvedValueOnce(null);

    await expect(service.vehicleExists('vehicle-1', tenantId)).resolves.toBe(
      true,
    );
    await expect(service.vehicleExists('vehicle-1', tenantId)).resolves.toBe(
      false,
    );

    expect(prisma.vehicle.findFirst).toHaveBeenCalledWith({
      where: { id: 'vehicle-1', tenant_id: tenantId },
      select: { id: true },
    });
  });

  it('re-reads a vehicle with its customer inside the tenant', async () => {
    await service.findVehicleWithCustomer('vehicle-1', tenantId);

    expect(prisma.vehicle.findFirst).toHaveBeenCalledWith({
      where: { id: 'vehicle-1', tenant_id: tenantId },
      include: { customer: true },
    });
  });

  it('scopes every site-owned detail history to the authorized sites', async () => {
    await service.findVehicleDetail('vehicle-1', tenantId, [siteId]);

    const { where, include } = prisma.vehicle.findFirst.mock.calls[0][0];
    const siteScope = { site_id: { in: [siteId] } };

    expect(where).toEqual({ id: 'vehicle-1', tenant_id: tenantId });
    expect(include.sales_orders.where).toEqual(siteScope);
    expect(include.workshop_orders.where).toEqual({
      tenant_id: tenantId,
      ...siteScope,
    });
    expect(include.invoices.where).toEqual({
      tenant_id: tenantId,
      ...siteScope,
    });
    expect(include.purchases.where).toEqual(siteScope);
    expect(include.sales.where).toEqual(siteScope);
  });

  it('loads the invoice reference of each sale for the Gewährleistung links', async () => {
    await service.findVehicleDetail('vehicle-1', tenantId, [siteId]);

    const { include } = prisma.vehicle.findFirst.mock.calls[0][0];

    expect(include.sales.include.invoice.select).toEqual({
      id: true,
      invoice_number: true,
      tax_mode: true,
    });
  });

  it('loads the active parties and open service-due notices inside the tenant', async () => {
    await service.findVehicleDetail('vehicle-1', tenantId, [siteId]);

    const { include } = prisma.vehicle.findFirst.mock.calls[0][0];

    expect(include.parties.where).toMatchObject({ tenant_id: tenantId });
    expect(include.parties.where.AND).toHaveLength(2);
    expect(include.notices.where).toEqual({
      tenant_id: tenantId,
      status: 'OPEN',
    });
  });

  it('lists a page of vehicles with the same where clause used for counting', async () => {
    const where = { tenant_id: tenantId };
    const orderBy = [{ make: 'asc' as const }];
    prisma.vehicle.findMany.mockResolvedValue([{ id: 'vehicle-1' }]);
    prisma.vehicle.count.mockResolvedValue(1);

    await expect(
      service.listVehicles({ tenantId, where, orderBy, skip: 10, take: 10 }),
    ).resolves.toEqual({
      rows: [{ id: 'vehicle-1', legacy_ids: [] }],
      total: 1,
    });

    expect(prisma.vehicle.findMany).toHaveBeenCalledWith({
      where,
      include: { customer: true, location: true, reserved_for_customer: true },
      skip: 10,
      take: 10,
      orderBy,
    });
    expect(prisma.vehicle.count).toHaveBeenCalledWith({ where });
  });

  it('loads the vehicles of a Pickerl page by id with their inspection records', async () => {
    await service.findPickerlVehiclesByIds(tenantId, ['v-1', 'v-2']);

    expect(prisma.vehicle.findMany).toHaveBeenCalledWith({
      where: { tenant_id: tenantId, id: { in: ['v-1', 'v-2'] } },
      include: {
        customer: true,
        inspection_records: {
          orderBy: [
            { inspected_on: 'desc' },
            { plaketten_valid_until_year: 'asc' },
            { plaketten_valid_until_month: 'asc' },
          ],
          select: {
            inspected_on: true,
            plaketten_valid_until_year: true,
            plaketten_valid_until_month: true,
            source: true,
            external_inspection_result_id: true,
          },
        },
      },
    });
  });

  it('loads nothing for an empty Pickerl page', async () => {
    await expect(
      service.findPickerlVehiclesByIds(tenantId, []),
    ).resolves.toEqual([]);

    expect(prisma.vehicle.findMany).not.toHaveBeenCalled();
  });

  it('reads the distinct due months of the tenant contact logs', async () => {
    prisma.pickerlContactLog.findMany.mockResolvedValue([
      { due_month: '2026-12' },
      { due_month: null },
    ]);

    await expect(
      service.findPickerlContactDueMonths(tenantId),
    ).resolves.toEqual(['2026-12']);

    expect(prisma.pickerlContactLog.findMany).toHaveBeenCalledWith({
      where: { tenant_id: tenantId, due_month: { not: null } },
      distinct: ['due_month'],
      select: { due_month: true },
    });
  });

  it('finds the contacts with former keepers of the tenant (AUT-3671)', async () => {
    const vehicle = { customer_id: 'keeper-new' };
    prisma.pickerlContactLog.findMany.mockResolvedValue([
      { id: 'current', customer_id: 'keeper-new', vehicle },
      { id: 'former', customer_id: 'keeper-old', vehicle },
      { id: 'erased', customer_id: null, vehicle },
    ]);

    await expect(
      service.findPickerlFormerKeeperLogIds(tenantId),
    ).resolves.toEqual(['former', 'erased']);
    expect(prisma.pickerlContactLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: tenantId } }),
    );
  });

  it('finds the vehicles whose latest contact carries the asked outcome', async () => {
    prisma.pickerlContactLog.findMany
      .mockResolvedValueOnce([{ vehicle_id: 'v-1' }, { vehicle_id: 'v-2' }])
      .mockResolvedValueOnce([
        { vehicle_id: 'v-1', due_month: '2026-12', outcome: 'NO_ANSWER' },
        { vehicle_id: 'v-2', due_month: null, outcome: 'REACHED' },
        { vehicle_id: 'v-2', due_month: '2026-11', outcome: 'NO_ANSWER' },
      ]);

    await expect(
      service.findPickerlLatestOutcomeMatches(tenantId, 'NO_ANSWER'),
    ).resolves.toEqual([
      { vehicleId: 'v-1', dueMonth: '2026-12' },
      { vehicleId: 'v-2', dueMonth: '2026-11' },
    ]);
    expect(prisma.pickerlContactLog.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { tenant_id: tenantId, vehicle_id: { in: ['v-1', 'v-2'] } },
        distinct: ['vehicle_id', 'due_month'],
      }),
    );
  });

  it('skips the latest-contact read when no log has the asked outcome', async () => {
    prisma.pickerlContactLog.findMany.mockResolvedValueOnce([]);

    await expect(
      service.findPickerlLatestOutcomeMatches(tenantId, 'DECLINED'),
    ).resolves.toEqual([]);
    expect(prisma.pickerlContactLog.findMany).toHaveBeenCalledTimes(1);
  });

  it('reads the hides of the tenant with the due month and keeper they were set for', async () => {
    prisma.pickerlHiddenVehicle.findMany.mockResolvedValue([
      { vehicle_id: 'v-1', due_month: '2026-12', customer_id: 'c-1' },
    ]);

    await expect(service.findPickerlHiddenRows(tenantId)).resolves.toEqual([
      { vehicleId: 'v-1', dueMonth: '2026-12', customerId: 'c-1' },
    ]);
    expect(prisma.pickerlHiddenVehicle.findMany).toHaveBeenCalledWith({
      where: { tenant_id: tenantId },
      select: { vehicle_id: true, due_month: true, customer_id: true },
    });
  });

  describe('findPickerlDueRankedPage', () => {
    const filter = {
      today: new Date(Date.UTC(2026, 11, 9, 12)),
      windowEndDate: null,
    };

    it('reads only the buckets a page overlaps and totals all of them', async () => {
      // OVERDUE 3, IN_GRACE 0, DUE_SOON 2, OK 4, UNKNOWN with due 0, UNKNOWN without 1.
      [3, 0, 2, 4, 0, 1].forEach((count) =>
        prisma.vehicle.count.mockResolvedValueOnce(count),
      );
      prisma.vehicle.findMany
        .mockResolvedValueOnce([{ id: 'd-2' }])
        .mockResolvedValueOnce([{ id: 'o-1' }, { id: 'o-2' }, { id: 'o-3' }]);

      const result = await service.findPickerlDueRankedPage(tenantId, filter, {
        offset: 4,
        limit: 4,
      });

      expect(result).toEqual({
        ids: ['d-2', 'o-1', 'o-2', 'o-3'],
        total: 10,
      });
      expect(prisma.vehicle.findMany).toHaveBeenCalledTimes(2);
      expect(prisma.vehicle.findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ skip: 1, take: 1, select: { id: true } }),
      );
      expect(prisma.vehicle.findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ skip: 0, take: 3 }),
      );
    });

    it('reads nothing for an offset past the end but still reports the total', async () => {
      [3, 0, 2, 4, 0, 1].forEach((count) =>
        prisma.vehicle.count.mockResolvedValueOnce(count),
      );

      await expect(
        service.findPickerlDueRankedPage(tenantId, filter, {
          offset: 500,
          limit: 25,
        }),
      ).resolves.toEqual({ ids: [], total: 10 });

      expect(prisma.vehicle.findMany).not.toHaveBeenCalled();
    });

    it('scopes every bucket to the tenant and the customer role', async () => {
      prisma.vehicle.count.mockResolvedValue(0);

      await service.findPickerlDueRankedPage(tenantId, filter, {
        offset: 0,
        limit: 25,
      });

      expect(prisma.vehicle.count).toHaveBeenCalledTimes(6);
      for (const [args] of prisma.vehicle.count.mock.calls) {
        expect(JSON.stringify(args.where)).toContain(
          '{"tenant_id":"tenant-1","inventory_role":"CUSTOMER"}',
        );
      }
    });
  });

  it('finds open Pickerl orders by template code for the given vehicles in the tenant and authorized sites', async () => {
    await service.findOpenPickerlOrders(
      tenantId,
      [siteId, 'site-2'],
      ['vehicle-1', 'vehicle-2'],
    );

    expect(prisma.workshopOrder.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: tenantId,
        site_id: { in: [siteId, 'site-2'] },
        vehicle_id: { in: ['vehicle-1', 'vehicle-2'] },
        status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
        inspections: {
          some: {
            inspection_template: {
              tenant_id: tenantId,
              code: 'PICKERL_57A_PREP',
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        order_number: true,
        vehicle_id: true,
        site_id: true,
        site: { select: { name: true } },
        scheduled_start_at: true,
      },
    });
  });

  it('finds the newest open Pickerl order for one vehicle in the authorized sites of the tenant', async () => {
    await service.findOpenPickerlOrder('vehicle-1', tenantId, [
      siteId,
      'site-2',
    ]);

    expect(prisma.workshopOrder.findFirst).toHaveBeenCalledWith({
      where: {
        tenant_id: tenantId,
        site_id: { in: [siteId, 'site-2'] },
        vehicle_id: 'vehicle-1',
        status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
        inspections: {
          some: {
            inspection_template: {
              tenant_id: tenantId,
              code: 'PICKERL_57A_PREP',
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        order_number: true,
        site_id: true,
        site: { select: { name: true } },
        scheduled_start_at: true,
        tasks: {
          where: { tenant_id: tenantId, is_pickerl: true },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { id: true, status: true },
        },
      },
    });
  });

  it('returns the open Pickerl order with its §57a task, or null when none is open', async () => {
    prisma.workshopOrder.findFirst.mockResolvedValueOnce({
      id: 'order-1',
      order_number: 'WO-2026-0010',
      site_id: siteId,
      site: { name: 'Graz' },
      scheduled_start_at: null,
      tasks: [{ id: 'task-1', status: 'NOT_STARTED' }],
    });
    await expect(
      service.findOpenPickerlOrder('vehicle-1', tenantId, [siteId]),
    ).resolves.toEqual({
      id: 'order-1',
      order_number: 'WO-2026-0010',
      site_id: siteId,
      site: { name: 'Graz' },
      scheduled_start_at: null,
      pickerl_task_id: 'task-1',
      pickerl_task_status: 'NOT_STARTED',
    });

    prisma.workshopOrder.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.findOpenPickerlOrder('vehicle-1', tenantId, [siteId]),
    ).resolves.toBeNull();
  });

  describe('updateIfIdentityUnchangedWithMainContact', () => {
    function buildTx(currentCustomerId: string | null, count = 1) {
      const tx = {
        vehicle: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ customer_id: currentCustomerId }),
          // First call is the row lock, the second the guarded update.
          updateMany: jest
            .fn()
            .mockResolvedValueOnce({ count: 1 })
            .mockResolvedValue({ count }),
        },
        vehicleParty: {
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn().mockResolvedValue({
            id: 'p-new',
            role: 'OWNER',
            customer_id: 'cust-2',
            valid_from: new Date('2026-11-01T00:00:00.000Z'),
            valid_to: null,
          }),
        },
        customer: { findFirst: jest.fn().mockResolvedValue({ id: 'cust-2' }) },
      };
      (prisma as unknown as { $transaction: jest.Mock }).$transaction = jest
        .fn()
        .mockImplementation((fn: (client: unknown) => unknown) => fn(tx));
      return tx;
    }

    const input = (customerId: string | null) => ({
      id: 'vehicle-1',
      tenantId,
      existingVehicle: { id: 'vehicle-1', vin: null, plate: null },
      data: { customer_id: customerId },
      customerId,
      today: '2026-11-01',
    });

    it('hands the OWNER over when the customer really changes', async () => {
      const tx = buildTx('cust-1');

      await expect(
        service.updateIfIdentityUnchangedWithMainContact(input('cust-2')),
      ).resolves.toBe(1);

      expect(tx.vehicleParty.findMany).toHaveBeenCalled();
      expect(tx.vehicleParty.create).toHaveBeenCalled();
      // customer_id reaches the row only through the party writer (the last updateMany).
      expect(tx.vehicle.updateMany.mock.calls[1][0].data).not.toHaveProperty(
        'customer_id',
      );
    });

    it('does not touch the parties when the customer is repeated', async () => {
      const tx = buildTx('cust-1');

      await service.updateIfIdentityUnchangedWithMainContact(input('cust-1'));

      expect(tx.vehicleParty.findMany).not.toHaveBeenCalled();
      expect(tx.vehicleParty.create).not.toHaveBeenCalled();
    });

    it('writes no party when the identity guard is stale', async () => {
      const tx = buildTx('cust-1', 0);

      await expect(
        service.updateIfIdentityUnchangedWithMainContact(input('cust-2')),
      ).resolves.toBe(0);
      expect(tx.vehicleParty.findMany).not.toHaveBeenCalled();
    });
  });
});
