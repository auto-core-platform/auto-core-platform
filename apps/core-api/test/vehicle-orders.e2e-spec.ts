import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { GlobalExceptionFilter } from '../src/common/index.js';
import {
  addCalendarDays,
  calendarDateInTimeZone,
} from '../src/sales/helpers/invoice-number.helpers.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';
import { createMemberBearer } from './tenant-test-utils.js';

const ORDERS = '/api/vehicle-orders';
/** The sites of the suite are in Vienna; every date below is relative to today there. */
const TODAY = calendarDateInTimeZone(new Date(), 'Europe/Vienna');
const inDays = (days: number) => addCalendarDays(TODAY, days);

type Method = 'get' | 'post' | 'patch';
type Role = 'ACCOUNTING' | 'TECH' | 'SALES';

/** AUT-4544: vehicle orders without a VIN (spec "vehicle-order", slice A1). */
describe('Vehicle orders (AUT-4544 e2e)', () => {
  let suite: VehicleStockSuite;
  let app: INestApplication;
  let owner: string;
  const bearers = {} as Record<Role, string>;
  let mainSiteId: string;
  let secondSiteId: string;

  const call = (method: Method, url: string, auth: string, body?: object) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Authorization', auth);
    return body ? req.send(body) : req;
  };

  const createOrder = async (body: object = {}) =>
    (
      await call('post', ORDERS, owner, {
        make: 'Volkswagen',
        model: 'Golf',
        ...body,
      }).expect(201)
    ).body;

  const setDate = (
    id: string,
    kind: 'PROMISED' | 'EXPECTED',
    date: string,
    reason?: string,
  ) => call('post', `${ORDERS}/${id}/dates`, owner, { kind, date, reason });

  const listIds = async (query: string): Promise<string[]> =>
    (
      await call('get', `${ORDERS}?limit=100&${query}`, owner).expect(200)
    ).body.data.map((row: { id: string }) => row.id);

  async function createMember(role: Role, siteId: string) {
    const { basePrisma, prisma, tenantId } = suite;
    const ownerUser = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-user-${tenantId}` },
    });
    const bearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      {
        tenantId,
        firebaseUid: ownerUser.firebaseUid ?? '',
        email: ownerUser.email,
        role: TenantMemberRole.OWNER,
      },
      role,
    );
    const member = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-${role.toLowerCase()}-${tenantId}` },
    });
    await basePrisma.user.update({
      where: { id: member.id },
      data: { active_site_id: siteId },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: member.id,
        site_id: siteId,
        is_active: true,
      },
    });
    return bearer;
  }

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    suite = await createVehicleStockSuite({
      configureApp: (instance) =>
        instance.useGlobalFilters(new GlobalExceptionFilter()),
    });
    app = suite.app;
    owner = `Bearer ${suite.authToken}`;
    await suite.basePrisma.user.update({
      where: { firebaseUid: `e2e-user-${suite.tenantId}` },
      data: { firstName: 'Olga', lastName: 'Owner' },
    });
    mainSiteId = (
      await suite.prisma.site.findFirstOrThrow({
        where: { tenant_id: suite.tenantId, code: 'MAIN' },
      })
    ).id;
    secondSiteId = (await suite.createAdditionalLotSite({ code: 'ORD-B' })).site
      .id;
    bearers.ACCOUNTING = await createMember('ACCOUNTING', mainSiteId);
    bearers.TECH = await createMember('TECH', mainSiteId);
    bearers.SALES = await createMember('SALES', mainSiteId);
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  it('saves a stock order without VIN and price as draft, without a vehicle, ledger row or stock value', async () => {
    const counts = async () => ({
      vehicles: await suite.prisma.vehicle.count(),
      ledger: await suite.prisma.vehicleLedgerEntry.count(),
      stock: (await call('get', '/api/vehicle-stock', owner).expect(200)).body,
    });
    const before = await counts();

    const order = await createOrder();

    expect(order.status).toBe('DRAFT');
    expect(order.order_number).toBe(
      `VO-${TODAY.slice(0, 4)}-${order.order_number.slice(-4)}`,
    );
    expect(order.expected_purchase_price_net).toBeNull();
    expect(await counts()).toEqual(before);
  });

  it('refuses "ordered" without a supplier and accepts it with one', async () => {
    const order = await createOrder();

    const refused = await call(
      'post',
      `${ORDERS}/${order.id}/order`,
      owner,
    ).expect(400);
    expect(refused.body.code).toBe('VEHICLE_ORDER_VENDOR_REQUIRED');

    await call('patch', `${ORDERS}/${order.id}`, owner, {
      vendor_id: suite.vendorId,
    }).expect(200);
    const ordered = await call(
      'post',
      `${ORDERS}/${order.id}/order`,
      owner,
    ).expect(201);
    expect(ordered.body.status).toBe('ORDERED');

    const again = await call(
      'post',
      `${ORDERS}/${order.id}/order`,
      owner,
    ).expect(409);
    expect(again.body.code).toBe('VEHICLE_ORDER_CHANGED');
    const emptied = await call('patch', `${ORDERS}/${order.id}`, owner, {
      vendor_id: null,
    }).expect(400);
    expect(emptied.body.code).toBe('VEHICLE_ORDER_VENDOR_REQUIRED');
  });

  it('keeps both expected dates in the history with user and time', async () => {
    const order = await createOrder();
    await setDate(order.id, 'EXPECTED', inDays(10)).expect(201);
    const moved = await setDate(order.id, 'EXPECTED', inDays(24)).expect(201);

    expect(moved.body.expected_date).toBe(inDays(24));
    expect(moved.body.date_changes).toEqual([
      expect.objectContaining({
        kind: 'EXPECTED',
        old_date: inDays(10),
        new_date: inDays(24),
        source: 'MANUAL',
        user_name: 'Olga Owner',
        createdAt: expect.any(String),
      }),
      expect.objectContaining({ old_date: null, new_date: inDays(10) }),
    ]);
  });

  it('needs a reason to change a promised date', async () => {
    const order = await createOrder();
    await setDate(order.id, 'PROMISED', inDays(5)).expect(201);

    const refused = await setDate(order.id, 'PROMISED', inDays(9)).expect(400);
    expect(refused.body.code).toBe('VEHICLE_ORDER_DATE_REASON_REQUIRED');

    const changed = await setDate(
      order.id,
      'PROMISED',
      inDays(9),
      'Supplier delay',
    ).expect(201);
    expect(changed.body.date_changes[0]).toMatchObject({
      reason: 'Supplier delay',
    });
  });

  it('lists an order whose expected date was yesterday as overdue by the supplier date', async () => {
    const late = await createOrder();
    await setDate(late.id, 'EXPECTED', inDays(-1)).expect(201);
    const dueToday = await createOrder();
    await setDate(dueToday.id, 'EXPECTED', TODAY).expect(201);

    const ids = await listIds('view=overdue');

    expect(ids).toContain(late.id);
    expect(ids).not.toContain(dueToday.id);
    const row = (
      await call('get', `${ORDERS}?view=overdue&limit=100`, owner).expect(200)
    ).body.data.find((entry: { id: string }) => entry.id === late.id);
    expect(row.overdue).toEqual(['EXPECTED']);
  });

  it('marks a later expected date than promised as at risk, not overdue', async () => {
    const order = await createOrder();
    await setDate(order.id, 'PROMISED', inDays(7)).expect(201);
    const result = await setDate(order.id, 'EXPECTED', inDays(26)).expect(201);

    expect(result.body).toMatchObject({ at_risk: true, overdue: [] });
    expect(await listIds('view=overdue')).not.toContain(order.id);
  });

  it('filters "arrives this month" by the expected date of open orders', async () => {
    const thisMonth = await createOrder();
    await setDate(thisMonth.id, 'EXPECTED', TODAY).expect(201);
    const later = await createOrder();
    await setDate(later.id, 'EXPECTED', inDays(62)).expect(201);
    const undated = await createOrder();

    const ids = await listIds('view=arrives_this_month');

    expect(ids).toContain(thisMonth.id);
    expect(ids).not.toContain(later.id);
    expect(ids).not.toContain(undated.id);
  });

  it('cancels only with a reason, finally, and takes the order out of the open list', async () => {
    const order = await createOrder();
    await setDate(order.id, 'EXPECTED', inDays(-3)).expect(201);
    await call('post', `${ORDERS}/${order.id}/cancel`, owner, {
      reason: '  ',
    }).expect(400);

    const cancelled = await call(
      'post',
      `${ORDERS}/${order.id}/cancel`,
      owner,
      { reason: 'Customer changed their mind' },
    ).expect(201);

    expect(cancelled.body).toMatchObject({
      status: 'CANCELLED',
      cancel_reason: 'Customer changed their mind',
      overdue: [],
    });
    expect(await listIds('view=open')).not.toContain(order.id);
    expect(await listIds('view=cancelled')).toContain(order.id);
    const edited = await call('patch', `${ORDERS}/${order.id}`, owner, {
      color: 'Blue',
    }).expect(409);
    expect(edited.body.code).toBe('VEHICLE_ORDER_CLOSED');
  });

  it('replaces options, keeps the supplier number unique and copies only the configuration', async () => {
    const source = await createOrder({
      vendor_id: suite.vendorId,
      supplier_order_number: 'SUP-1',
      variant: 'GTI',
      options: [
        { code: 'PDC', text: 'Parking sensors', list_price_net: 450 },
        { text: 'Tow bar' },
      ],
    });
    await setDate(source.id, 'EXPECTED', inDays(30)).expect(201);

    const taken = await call('post', ORDERS, owner, {
      make: 'Volkswagen',
      model: 'Polo',
      vendor_id: suite.vendorId,
      supplier_order_number: 'SUP-1',
    }).expect(409);
    expect(taken.body.code).toBe('VEHICLE_ORDER_SUPPLIER_NUMBER_TAKEN');

    // The number is unique per supplier and brand, not per supplier alone.
    await createOrder({
      make: 'Skoda',
      vendor_id: suite.vendorId,
      supplier_order_number: 'SUP-1',
    });

    const copy = (
      await call('post', `${ORDERS}/${source.id}/copy`, owner).expect(201)
    ).body;
    expect(copy).toMatchObject({
      status: 'DRAFT',
      variant: 'GTI',
      vendor_id: suite.vendorId,
      supplier_order_number: null,
      expected_date: null,
      date_changes: [],
    });
    expect(copy.order_number).not.toBe(source.order_number);
    expect(copy.options.map((o: { text: string }) => o.text)).toEqual([
      'Parking sensors',
      'Tow bar',
    ]);

    const replaced = await call('patch', `${ORDERS}/${copy.id}`, owner, {
      options: [{ text: 'Roof rails' }],
    }).expect(200);
    expect(replaced.body.options).toHaveLength(1);
  });

  it('is not found for a user of another site or tenant', async () => {
    const order = await createOrder();
    // The sales user moves to the second site only.
    const { basePrisma, prisma, tenantId } = suite;
    const member = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-sales-${tenantId}` },
    });
    await prisma.siteMembership.updateMany({
      where: { tenant_id: tenantId, user_id: member.id },
      data: { site_id: secondSiteId },
    });
    await basePrisma.user.update({
      where: { id: member.id },
      data: { active_site_id: secondSiteId },
    });
    try {
      await call('get', `${ORDERS}/${order.id}`, bearers.SALES).expect(404);
      await call(
        'get',
        `${ORDERS}/${order.id}`,
        `Bearer ${suite.otherAuthToken}`,
      ).expect(404);
    } finally {
      await prisma.siteMembership.updateMany({
        where: { tenant_id: tenantId, user_id: member.id },
        data: { site_id: mainSiteId },
      });
      await basePrisma.user.update({
        where: { id: member.id },
        data: { active_site_id: mainSiteId },
      });
    }
  });

  it('lets accounting read without the purchase price, refuses its writes and every technician call', async () => {
    const order = await createOrder({ expected_purchase_price_net: 24000 });

    const asSales = await call(
      'get',
      `${ORDERS}/${order.id}`,
      bearers.SALES,
    ).expect(200);
    expect(asSales.body.expected_purchase_price_net).toBe('24000.00');
    const asAccounting = await call(
      'get',
      `${ORDERS}/${order.id}`,
      bearers.ACCOUNTING,
    ).expect(200);
    expect(asAccounting.body).not.toHaveProperty('expected_purchase_price_net');
    await call('get', ORDERS, bearers.ACCOUNTING).expect(200);

    const writes: Array<[Method, string, object]> = [
      ['post', ORDERS, { make: 'VW', model: 'Golf' }],
      ['patch', `${ORDERS}/${order.id}`, { color: 'Red' }],
      ['post', `${ORDERS}/${order.id}/order`, {}],
      ['post', `${ORDERS}/${order.id}/dates`, { kind: 'EXPECTED', date: TODAY }],
      ['post', `${ORDERS}/${order.id}/cancel`, { reason: 'x' }],
      ['post', `${ORDERS}/${order.id}/copy`, {}],
    ];
    for (const [method, url, body] of writes) {
      await call(method, url, bearers.ACCOUNTING, body).expect(403);
      await call(method, url, bearers.TECH, body).expect(403);
    }
    await call('get', ORDERS, bearers.TECH).expect(403);
    await call('get', `${ORDERS}/${order.id}`, bearers.TECH).expect(403);
  });

  it('refuses to delete a supplier with orders and to deactivate a site with an open order', async () => {
    const blockedVendor = await suite.prisma.vendor.create({
      data: { tenant_id: suite.tenantId, name: 'Order Importer' },
    });
    const order = await createOrder({ vendor_id: blockedVendor.id });
    const vendorDelete = await request(app.getHttpServer())
      .delete(`/api/vendors/${blockedVendor.id}`)
      .set('Authorization', owner)
      .expect(400);
    expect(vendorDelete.body).toMatchObject({ vehicleOrders: '1' });

    await suite.prisma.vehicleOrder.update({
      where: { id: order.id, tenant_id: suite.tenantId },
      data: { site_id: secondSiteId },
    });
    const refused = await call('patch', `/api/sites/${secondSiteId}`, owner, {
      isActive: false,
    }).expect(422);
    expect(refused.body.code).toBe('SITE_DEACTIVATION_BLOCKED');

    await suite.prisma.vehicleOrder.update({
      where: { id: order.id, tenant_id: suite.tenantId },
      data: { status: 'CANCELLED' },
    });
    await call('patch', `/api/sites/${secondSiteId}`, owner, {
      isActive: false,
    }).expect(200);
  });
});
