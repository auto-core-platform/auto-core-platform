import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TyreStorageClock } from '../src/tyre-storage/tyre-storage.clock.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { testTyreSetNumber } from './tyre-set-number-fixture.js';

/** AUT-2440: explicit outgoing set per booked order and the picking-list source derived from it. */
describe('Tyre outbound assignment (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let token: string;
  let otherToken: string;
  let tenantId: string;
  let userId: string;
  let siteId: string;
  let branchSiteId: string;
  let customerId: string;
  let vehicleId: string;
  let otherVehicleId: string;
  let rackId: string;
  let sequence = 0;

  // Appointment day three days ahead (UTC calendar), derived from the clock the app runs on.
  const dayMs = 86_400_000;
  const base = new Date(Date.now() + 3 * dayMs);
  const DAY = base.toISOString().slice(0, 10);
  const NEXT_DAY = new Date(base.getTime() + dayMs).toISOString().slice(0, 10);
  const noon = (isoDate: string) => new Date(`${isoDate}T11:00:00.000Z`);

  async function createOrder(
    overrides: {
      vehicle?: string;
      status?: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS' | 'CANCELLED';
      scheduledStartAt?: Date | null;
      site?: string;
    } = {},
  ): Promise<string> {
    sequence += 1;
    return (
      await tenantPrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: overrides.site ?? siteId,
          order_number: `OUT-${tenantId.slice(0, 6)}-${Date.now()}-${sequence}`,
          status: overrides.status ?? 'SCHEDULED',
          customer_id: customerId,
          vehicle_id: overrides.vehicle ?? vehicleId,
          odometer: 1000,
          fuel_level: 50,
          scheduled_start_at:
            overrides.scheduledStartAt === undefined
              ? noon(DAY)
              : overrides.scheduledStartAt,
        },
      })
    ).id;
  }

  async function createSet(
    label: string,
    overrides: {
      vehicle?: string;
      status?: 'IN_STORAGE' | 'ON_VEHICLE';
      bin?: string;
      season?: 'SUMMER' | 'WINTER';
    } = {},
  ): Promise<string> {
    return (
      await tenantPrisma.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: tenantId,
          customer_id: customerId,
          vehicle_id: overrides.vehicle ?? vehicleId,
          site_id: siteId,
          location_id: rackId,
          bin_label: overrides.bin ?? 'B1',
          label,
          season: overrides.season ?? 'WINTER',
          status: overrides.status ?? 'IN_STORAGE',
        },
      })
    ).id;
  }

  const assign = (orderId: string, tyreSetId: string, bearer = token) =>
    request(app.getHttpServer())
      .put(`/api/tyre-outbound-assignments/orders/${orderId}`)
      .set('Authorization', `Bearer ${bearer}`)
      .send({ tyreSetId });
  const release = (orderId: string) =>
    request(app.getHttpServer())
      .delete(`/api/tyre-outbound-assignments/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`);
  const stateOf = (orderId: string, bearer = token) =>
    request(app.getHttpServer())
      .get(`/api/tyre-outbound-assignments/orders/${orderId}`)
      .set('Authorization', `Bearer ${bearer}`);
  const pickable = (date: string, bearer = token) =>
    request(app.getHttpServer())
      .get('/api/tyre-outbound-assignments')
      .query({ date })
      .set('Authorization', `Bearer ${bearer}`);
  const orderIds = (body: { items: Array<{ workshopOrderId: string }> }) =>
    body.items.map((item) => item.workshopOrderId);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const tenant = await createTestTenant(prisma, 'tyre-outbound');
    tenantId = tenant.tenantId;
    tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    const other = await createTestTenant(prisma, 'tyre-outbound-b');
    otherToken = createTestAuthToken(app.get(AuthService), other);
    userId = (
      await prisma.user.findUniqueOrThrow({
        where: { firebaseUid: tenant.firebaseUid },
        select: { id: true },
      })
    ).id;
    siteId = (
      await tenantPrisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, code: 'MAIN' },
      })
    ).id;
    branchSiteId = (
      await tenantPrisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: (
            await tenantPrisma.legalEntity.findFirstOrThrow({
              where: { tenant_id: tenantId },
            })
          ).id,
          code: 'BRANCH',
          name: 'Branch site',
          is_active: true,
        },
      })
    ).id;
    customerId = (
      await tenantPrisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Pilot',
          last_name: 'Customer',
          email: `pilot-${tenantId}@example.com`,
          type: 'PRIVATE',
          phone: '+43123456789',
        },
      })
    ).id;
    const makeVehicle = async (plate: string) =>
      (
        await tenantPrisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: customerId,
            make: 'VW',
            model: 'Golf',
            year: 2020,
            plate,
            inventory_role: 'CUSTOMER',
          },
        })
      ).id;
    vehicleId = await makeVehicle('W-OUT-1');
    otherVehicleId = await makeVehicle('W-OUT-2');
    rackId = (
      await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: 'OUT-RACK',
          name: 'Tyre rack',
          type: 'customer_storage',
        },
      })
    ).id;
  });

  afterAll(async () => {
    app.get(TyreStorageClock).setOverride(null);
    await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  it('shows the explicitly assigned set as the only pickable line of the appointment day', async () => {
    const order = await createOrder();
    const chosen = await createSet('Chosen winter set');
    await createSet('Season match winter set');

    const before = await stateOf(order).expect(200);
    expect(before.body).toMatchObject({
      state: 'NONE',
      pickable: false,
      set: null,
    });
    expect(orderIds((await pickable(DAY).expect(200)).body)).not.toContain(
      order,
    );

    const res = await assign(order, chosen).expect(200);
    expect(res.body).toMatchObject({
      workshopOrderId: order,
      state: 'ASSIGNED',
      pickable: true,
      set: {
        tyreSetId: chosen,
        label: 'Chosen winter set',
        locationCode: 'OUT-RACK',
        binLabel: 'B1',
      },
    });
    const list = await pickable(DAY).expect(200);
    const mine = list.body.items.filter(
      (item: { workshopOrderId: string }) => item.workshopOrderId === order,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      plate: 'W-OUT-1',
      set: { tyreSetId: chosen },
    });
    expect(list.body.date).toBe(DAY);
  });

  it('offers no line for a general appointment, a season match or an existing preparation tick', async () => {
    const generalOrder = await createOrder();
    const seasonSet = await createSet('Only a season match');
    await tenantPrisma.tyreSetPreparation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        tyre_set_id: seasonSet,
        workshop_order_id: generalOrder,
        prepared_by_user_id: userId,
        prepared_at: new Date(),
      },
    });
    const body = (await pickable(DAY).expect(200)).body;
    expect(orderIds(body)).not.toContain(generalOrder);
    expect(
      body.items.map(
        (item: { set: { tyreSetId: string } }) => item.set.tyreSetId,
      ),
    ).not.toContain(seasonSet);
  });

  it('keeps an ambiguous assignment out of the list until the conflict is resolved in ACP', async () => {
    const orderA = await createOrder();
    const orderB = await createOrder();
    const shared = await createSet('Shared set');
    await assign(orderA, shared).expect(200);
    const second = await assign(orderB, shared).expect(200);

    expect(second.body).toMatchObject({ state: 'CONFLICT', pickable: false });
    expect(second.body.competingOrders).toEqual([
      expect.objectContaining({ workshopOrderId: orderA }),
    ]);
    expect((await stateOf(orderA).expect(200)).body.state).toBe('CONFLICT');
    const conflicted = orderIds((await pickable(DAY).expect(200)).body);
    expect(conflicted).not.toContain(orderA);
    expect(conflicted).not.toContain(orderB);

    await release(orderB).expect(200);
    const resolved = await stateOf(orderA).expect(200);
    expect(resolved.body).toMatchObject({ state: 'ASSIGNED', pickable: true });
    expect(orderIds((await pickable(DAY).expect(200)).body)).toContain(orderA);
  });

  it('replaces the set of an order and keeps one open assignment per order', async () => {
    const order = await createOrder();
    const first = await createSet('First pick');
    const second = await createSet('Second pick');
    await assign(order, first).expect(200);
    await assign(order, first).expect(200);
    const swapped = await assign(order, second).expect(200);
    expect(swapped.body.set.tyreSetId).toBe(second);

    const rows = await tenantPrisma.tyreSetOutboundAssignment.findMany({
      where: { tenant_id: tenantId, workshop_order_id: order },
      orderBy: { createdAt: 'asc' },
    });
    expect(
      rows.map((row) => [row.tyre_set_id, row.released_at !== null]),
    ).toEqual([
      [first, true],
      [second, false],
    ]);
  });

  it('removes the line when the order is cancelled and follows a reschedule on the next read', async () => {
    const cancelled = await createOrder();
    const moved = await createOrder();
    await assign(cancelled, await createSet('Cancelled order set')).expect(200);
    await assign(moved, await createSet('Moved order set')).expect(200);
    expect(orderIds((await pickable(DAY).expect(200)).body)).toEqual(
      expect.arrayContaining([cancelled, moved]),
    );

    await tenantPrisma.workshopOrder.update({
      where: { id: cancelled },
      data: { status: 'CANCELLED' },
    });
    await tenantPrisma.workshopOrder.update({
      where: { id: moved },
      data: { scheduled_start_at: noon(NEXT_DAY) },
    });

    const today = orderIds((await pickable(DAY).expect(200)).body);
    expect(today).not.toContain(cancelled);
    expect(today).not.toContain(moved);
    expect(orderIds((await pickable(NEXT_DAY).expect(200)).body)).toContain(
      moved,
    );
    expect((await stateOf(cancelled).expect(200)).body.pickable).toBe(false);
  });

  it('derives the calendar day from the appointment in the site time zone', async () => {
    const order = await createOrder({
      scheduledStartAt: new Date(
        new Date(`${DAY}T00:00:00.000Z`).getTime() - 30 * 60_000,
      ),
    });
    await assign(order, await createSet('Late evening UTC set')).expect(200);
    // 23:30 UTC the evening before is 00:30/01:30 on DAY in Vienna.
    expect(orderIds((await pickable(DAY).expect(200)).body)).toContain(order);
    const previous = new Date(base.getTime() - dayMs)
      .toISOString()
      .slice(0, 10);
    expect(orderIds((await pickable(previous).expect(200)).body)).not.toContain(
      order,
    );
  });

  it('drops a line when its set leaves storage', async () => {
    const order = await createOrder();
    const set = await createSet('Leaves storage');
    await assign(order, set).expect(200);
    await tenantPrisma.tyreSet.update({
      where: { id: set },
      data: { status: 'ON_VEHICLE' },
    });
    expect((await stateOf(order).expect(200)).body).toMatchObject({
      state: 'SET_UNAVAILABLE',
      pickable: false,
    });
    expect(orderIds((await pickable(DAY).expect(200)).body)).not.toContain(
      order,
    );
  });

  async function checkOutSet(set: string, forOrder: string | null) {
    await tenantPrisma.tyreSetEvent.create({
      data: {
        tenant_id: tenantId,
        tyre_set_id: set,
        event_type: 'CHECK_OUT',
        occurred_at: new Date(),
        workshop_order_id: forOrder,
      },
    });
    await tenantPrisma.tyreSet.update({
      where: { id: set },
      data: { status: 'ON_VEHICLE' },
    });
  }

  it('shows FULFILLED when the set was checked out for the same order', async () => {
    const order = await createOrder();
    const set = await createSet('Out for this order');
    await assign(order, set).expect(200);
    await checkOutSet(set, order);
    expect((await stateOf(order).expect(200)).body).toMatchObject({
      state: 'FULFILLED',
      pickable: false,
    });
    expect(orderIds((await pickable(DAY).expect(200)).body)).not.toContain(
      order,
    );
  });

  it.each([
    ['another order', true],
    ['no order', false],
  ])(
    'keeps SET_UNAVAILABLE when the set was checked out for %s',
    async (_name, otherOrder) => {
      const order = await createOrder();
      const set = await createSet('Out elsewhere');
      await assign(order, set).expect(200);
      await checkOutSet(set, otherOrder ? await createOrder() : null);
      expect((await stateOf(order).expect(200)).body).toMatchObject({
        state: 'SET_UNAVAILABLE',
        pickable: false,
      });
    },
  );

  it('keeps SET_UNAVAILABLE when a check-out for this order is followed by check-in and disposal', async () => {
    const order = await createOrder();
    const set = await createSet('Out, back, disposed');
    await assign(order, set).expect(200);
    await checkOutSet(set, order);
    for (const [eventType, status] of [
      ['CHECK_IN', 'IN_STORAGE'],
      ['DISPOSED', 'DISPOSED'],
    ] as const) {
      await tenantPrisma.tyreSetEvent.create({
        data: {
          tenant_id: tenantId,
          tyre_set_id: set,
          event_type: eventType,
          occurred_at: new Date(Date.now() + 1000),
        },
      });
      await tenantPrisma.tyreSet.update({
        where: { id: set },
        data: { status },
      });
    }
    expect((await stateOf(order).expect(200)).body).toMatchObject({
      state: 'SET_UNAVAILABLE',
      pickable: false,
    });
  });

  it('rejects invalid vehicle, tenant, site, state and order combinations without a write', async () => {
    const order = await createOrder();
    const foreignVehicleSet = await createSet('Other vehicle', {
      vehicle: otherVehicleId,
    });
    const onVehicle = await createSet('Not stored', { status: 'ON_VEHICLE' });
    const branchSet = (
      await tenantPrisma.tyreSet.create({
        data: {
          number: testTyreSetNumber(),
          tenant_id: tenantId,
          customer_id: customerId,
          vehicle_id: vehicleId,
          site_id: branchSiteId,
          label: 'Branch set',
          season: 'WINTER',
          status: 'IN_STORAGE',
        },
      })
    ).id;
    const own = await createSet('Own set');

    expect((await assign(order, foreignVehicleSet).expect(422)).body.code).toBe(
      'TYRE_OUTBOUND_VEHICLE_MISMATCH',
    );
    expect((await assign(order, onVehicle).expect(409)).body.code).toBe(
      'TYRE_SET_STATE_CHANGED',
    );
    await assign(order, branchSet).expect(404);
    await assign(order, 'does-not-exist').expect(404);
    await assign(order, own, otherToken).expect(404);

    const general = await createOrder({ scheduledStartAt: null });
    expect((await assign(general, own).expect(409)).body.code).toBe(
      'TYRE_OUTBOUND_ORDER_NOT_BOOKED',
    );
    const started = await createOrder({ status: 'IN_PROGRESS' });
    await assign(started, own).expect(409);
    const branchOrder = await createOrder({ site: branchSiteId });
    await assign(branchOrder, own).expect(404);

    expect(
      await tenantPrisma.tyreSetOutboundAssignment.count({
        where: {
          tenant_id: tenantId,
          workshop_order_id: { in: [order, general, started, branchOrder] },
        },
      }),
    ).toBe(0);
  });

  it('refuses a mismatching vehicle/site/set combination at the database level', async () => {
    const order = await createOrder();
    const foreign = await createSet('Foreign vehicle db', {
      vehicle: otherVehicleId,
    });
    await expect(
      tenantPrisma.tyreSetOutboundAssignment.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vehicle_id: vehicleId,
          tyre_set_id: foreign,
          workshop_order_id: order,
          assigned_by_user_id: userId,
          assigned_at: new Date(),
        },
      }),
    ).rejects.toThrow();
  });

  describe('Reifen vorbereiten and hand-out (AUT-4162)', () => {
    async function carWithTwoWinterSets() {
      sequence += 1;
      const vehicle = (
        await tenantPrisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: customerId,
            make: 'VW',
            model: 'Golf',
            year: 2020,
            plate: `W-PREP-${sequence}`,
            inventory_role: 'CUSTOMER',
          },
        })
      ).id;
      return {
        order: await createOrder({ vehicle }),
        old: await createSet('Winter alt', { vehicle }),
        fresh: await createSet('Winter neu', { vehicle }),
        summer: await createSet('Sommer', { vehicle, season: 'SUMMER' }),
      };
    }

    async function prepareRowsOf(order: string) {
      const res = await request(app.getHttpServer())
        .get('/api/tyre-sets/prepare')
        .query({ date: DAY })
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      return (
        res.body.items as Array<{
          workshopOrderId: string;
          tyreSetId: string;
          needsSetChoice: boolean;
        }>
      )
        .filter((item) => item.workshopOrderId === order)
        .map((item) => [item.tyreSetId, item.needsSetChoice]);
    }

    const checkOut = (setId: string, body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post(`/api/tyre-sets/${setId}/check-out`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    const openAssignments = (order: string) =>
      tenantPrisma.tyreSetOutboundAssignment.count({
        where: {
          tenant_id: tenantId,
          workshop_order_id: order,
          released_at: null,
        },
      });

    beforeAll(async () => {
      // The winter swap day is the 1st of the appointment month and the summer one the next, so the
      // season of DAY is winter whenever the suite runs.
      const month = Number(DAY.slice(5, 7));
      const season = {
        tyre_prepare_list_enabled: true,
        winter_swap_month: month,
        winter_swap_day: 1,
        summer_swap_month: (month % 12) + 1,
        summer_swap_day: 1,
      };
      await tenantPrisma.tyreStorageSettings.upsert({
        where: { tenant_id: tenantId },
        create: { tenant_id: tenantId, ...season },
        update: season,
      });
    });

    it('marks several fitting sets without assignment and lists only the assigned one', async () => {
      const car = await carWithTwoWinterSets();
      await expect(prepareRowsOf(car.order)).resolves.toEqual([
        [car.old, true],
        [car.fresh, true],
      ]);

      await assign(car.order, car.fresh).expect(200);
      await expect(prepareRowsOf(car.order)).resolves.toEqual([
        [car.fresh, false],
      ]);

      await assign(car.order, car.summer).expect(200);
      await expect(prepareRowsOf(car.order)).resolves.toEqual([
        [car.summer, false],
      ]);

      await checkOut(car.summer, { workshopOrderId: car.order }).expect(200);
      await expect(prepareRowsOf(car.order)).resolves.toEqual([]);
    });

    it('asks before handing out another set and releases the assignment on yes', async () => {
      const car = await carWithTwoWinterSets();
      await assign(car.order, car.fresh).expect(200);

      const refused = await checkOut(car.old, {
        workshopOrderId: car.order,
      }).expect(409);
      expect(refused.body.code).toBe('TYRE_OUTBOUND_OTHER_SET_ASSIGNED');
      expect(
        (
          await tenantPrisma.tyreSet.findFirstOrThrow({
            where: { id: car.old, tenant_id: tenantId },
          })
        ).status,
      ).toBe('IN_STORAGE');
      await expect(openAssignments(car.order)).resolves.toBe(1);

      await checkOut(car.old, {
        workshopOrderId: car.order,
        confirmOtherSet: true,
      }).expect(200);
      await expect(openAssignments(car.order)).resolves.toBe(0);
      await expect(prepareRowsOf(car.order)).resolves.toEqual([]);
    });

    it('asks before a wheel swap hands out another set and books nothing until yes', async () => {
      const car = await carWithTwoWinterSets();
      await assign(car.order, car.fresh).expect(200);
      const { vehicle_id: vehicle } =
        await tenantPrisma.tyreSet.findFirstOrThrow({
          where: { id: car.old, tenant_id: tenantId },
        });
      const key = `swap-${car.order}`;
      const swap = (extra: Record<string, unknown>) =>
        request(app.getHttpServer())
          .post('/api/tyre-sets/swap')
          .set('Authorization', `Bearer ${token}`)
          .set('Idempotency-Key', key)
          .send({
            workshopOrderId: car.order,
            outgoingId: car.old,
            locationId: rackId,
            newSet: {
              customerId,
              vehicleId: vehicle,
              label: 'Abgenommen',
              season: 'SUMMER',
            },
            ...extra,
          });

      const refused = await swap({}).expect(409);
      expect(refused.body.code).toBe('TYRE_OUTBOUND_OTHER_SET_ASSIGNED');
      await expect(openAssignments(car.order)).resolves.toBe(1);
      await expect(
        tenantPrisma.tyreSet.count({
          where: { tenant_id: tenantId, label: 'Abgenommen' },
        }),
      ).resolves.toBe(0);

      const booked = await swap({ confirmOtherSet: true });
      expect(booked.status).toBeLessThan(300);
      await expect(openAssignments(car.order)).resolves.toBe(0);
      // A repeat after a lost answer starts unconfirmed again and returns the booked set.
      const repeated = await swap({});
      expect(repeated.body.id).toBe(booked.body.id);
    });
  });

  it('is limited to workshop desk roles', async () => {
    const order = await createOrder();
    const set = await createSet('Role set');
    for (const role of ['TECH', 'ACCOUNTING'] as const) {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role },
      });
      try {
        await assign(order, set).expect(403);
        await release(order).expect(403);
        await stateOf(order).expect(403);
        await pickable(DAY).expect(403);
      } finally {
        await tenantPrisma.tenantMember.updateMany({
          where: { tenant_id: tenantId, user_id: userId },
          data: { role: 'ADMIN' },
        });
      }
    }
    await tenantPrisma.tenantMember.updateMany({
      where: { tenant_id: tenantId, user_id: userId },
      data: { role: 'SALES' },
    });
    try {
      await assign(order, set).expect(200);
    } finally {
      await tenantPrisma.tenantMember.updateMany({
        where: { tenant_id: tenantId, user_id: userId },
        data: { role: 'ADMIN' },
      });
    }
  });

  it('orders lines by rack, bin and time with a stable tie-breaker', async () => {
    const lateOrder = await createOrder({ scheduledStartAt: noon(DAY) });
    const earlyOrder = await createOrder({
      scheduledStartAt: new Date(noon(DAY).getTime() - 3_600_000),
    });
    const binB = await createSet('Bin B', { bin: 'ZZ-B' });
    const binA = await createSet('Bin A', { bin: 'ZZ-A' });
    await assign(lateOrder, binB).expect(200);
    await assign(earlyOrder, binA).expect(200);
    const ids = orderIds((await pickable(DAY).expect(200)).body);
    expect(ids.indexOf(earlyOrder)).toBeLessThan(ids.indexOf(lateOrder));
  });
});
