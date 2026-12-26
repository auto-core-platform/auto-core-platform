import { INestApplication, NotFoundException } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import { Readable } from 'node:stream';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { GlobalExceptionFilter } from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { checkEntitiesUndoEligibility } from '../src/import/import-undo.guard.js';
import { UNDO_BLOCKED_REASONS } from '../src/import/import-undo.types.js';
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
const pdf = (label: string) => Buffer.from(`%PDF-1.4 ${label}`);

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
type Role = 'ACCOUNTING' | 'TECH';

/** AUT-4548: customer orders with agreed price, signed PDF and withdrawal (spec "vehicle-order", slice A3). */
describe('Vehicle order for a customer (AUT-4548 e2e)', () => {
  let suite: VehicleStockSuite;
  let app: INestApplication;
  let owner: string;
  const bearers = {} as Record<Role, string>;
  const objects = new Map<string, Buffer>();
  let customers = 0;

  const call = (method: Method, url: string, auth = owner, body?: object) => {
    const req = request(app.getHttpServer())
      [method](url)
      .set('Authorization', auth);
    return body ? req.send(body) : req;
  };

  const createCustomer = async (lastName = `Muster${(customers += 1)}`) =>
    suite.prisma.customer.create({
      data: {
        tenant_id: suite.tenantId,
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: lastName,
      },
    });

  const createOrder = async (body: object = {}) =>
    (
      await call('post', ORDERS, owner, {
        make: 'Volkswagen',
        model: 'Golf',
        vendor_id: suite.vendorId,
        options: [{ code: 'PDC', text: 'Parking sensors' }],
        ...body,
      }).expect(201)
    ).body;

  const giveTo = (id: string, customerId: string, extra: object = {}) =>
    call('put', `${ORDERS}/${id}/customer`, owner, {
      customer_id: customerId,
      agreed_price_gross: 34800,
      ...extra,
    });

  const upload = (id: string, body: Buffer, signedOn = TODAY, auth = owner) =>
    request(app.getHttpServer())
      .post(`${ORDERS}/${id}/documents`)
      .set('Authorization', auth)
      .field('signed_on', signedOn)
      .attach('file', body, 'Bestellung Muster.pdf');

  const withdraw = (id: string, body: object = { reason: 'Finance refused' }) =>
    call('post', `${ORDERS}/${id}/withdraw`, owner, body);

  async function customerOrder(extra: object = {}) {
    const customer = await createCustomer();
    const order = await createOrder();
    await giveTo(order.id, customer.id, extra).expect(200);
    return { customer, orderId: order.id as string, order };
  }

  const download = (id: string, documentId: string, auth = owner) =>
    call('get', `${ORDERS}/${id}/documents/${documentId}`, auth).responseType(
      'blob',
    );

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    suite = await createVehicleStockSuite({
      configureApp: (instance) =>
        instance.useGlobalFilters(new GlobalExceptionFilter()),
    });
    app = suite.app;
    const storage = app.get(PdfStorage, { strict: false });
    jest
      .spyOn(storage, 'publishImmutableObject')
      .mockImplementation(async ({ key, body }) => {
        objects.set(key, body);
        return {} as never;
      });
    jest.spyOn(storage, 'getPdfStream').mockImplementation(async ({ key }) => {
      const body = objects.get(key);
      if (!body) throw new NotFoundException('PDF not found in storage');
      return {
        bucket: 'test',
        key,
        stream: Readable.from([body]),
        contentType: 'application/pdf',
        contentLength: body.length,
      };
    });
    owner = `Bearer ${suite.authToken}`;
    const ownerUser = await suite.basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-user-${suite.tenantId}` },
    });
    const site = await suite.prisma.site.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, code: 'MAIN' },
    });
    for (const role of ['ACCOUNTING', 'TECH'] as const) {
      bearers[role] = await createMemberBearer(
        suite.basePrisma,
        app.get(AuthService),
        {
          tenantId: suite.tenantId,
          firebaseUid: ownerUser.firebaseUid ?? '',
          email: ownerUser.email,
          role: TenantMemberRole.OWNER,
        },
        role,
      );
      const member = await suite.basePrisma.user.findFirstOrThrow({
        where: {
          firebaseUid: `e2e-${role.toLowerCase()}-${suite.tenantId}`,
        },
      });
      await suite.basePrisma.user.update({
        where: { id: member.id },
        data: { active_site_id: site.id },
      });
      await suite.prisma.siteMembership.create({
        data: {
          tenant_id: suite.tenantId,
          user_id: member.id,
          site_id: site.id,
          is_active: true,
        },
      });
    }
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  it('gives a stock order to a customer for 34,800.00: same number, history and audit entry', async () => {
    const customer = await createCustomer();
    const order = await createOrder();

    const given = (await giveTo(order.id, customer.id).expect(200)).body;

    expect(given).toMatchObject({
      order_number: order.order_number,
      customer_id: customer.id,
      customer_name: `Erika ${customer.last_name}`,
      agreed_price_gross: '34800.00',
      signature_state: 'NONE',
    });
    expect(given.customer_changes).toEqual([
      expect.objectContaining({
        kind: 'ASSIGNED',
        customer_id: customer.id,
      }),
    ]);
    const audit = await suite.prisma.auditLog.findMany({
      where: {
        tenant_id: suite.tenantId,
        entity_type: 'VehicleOrder',
        entity_id: order.id,
      },
    });
    expect(audit.some((row) => JSON.stringify(row).includes(customer.id))).toBe(
      true,
    );
    const listed = async (kind: string) =>
      (
        await call('get', `${ORDERS}?limit=100&kind=${kind}`).expect(200)
      ).body.data.map((row: { id: string }) => row.id);
    expect(await listed('customer')).toContain(order.id);
    expect(await listed('stock')).not.toContain(order.id);
  });

  it('refuses a customer without a price and keeps the stock order', async () => {
    const customer = await createCustomer();
    const order = await createOrder();

    const refused = await call('put', `${ORDERS}/${order.id}/customer`, owner, {
      customer_id: customer.id,
    }).expect(400);

    expect(refused.body.code).toBe('VEHICLE_ORDER_PRICE_REQUIRED');
    const after = await call('get', `${ORDERS}/${order.id}`).expect(200);
    expect(after.body.customer_id).toBeNull();
  });

  it('gives an order to another customer only after the withdrawal', async () => {
    const { orderId } = await customerOrder();
    const other = await createCustomer();

    const refused = await giveTo(orderId, other.id).expect(409);
    expect(refused.body.code).toBe('VEHICLE_ORDER_CUSTOMER_SET');
  });

  it('changes a signed order only with a reason, needs a new signature and keeps the old PDF', async () => {
    const { customer, orderId } = await customerOrder();
    const signed = (await upload(orderId, pdf('first')).expect(201)).body;
    expect(signed).toMatchObject({
      signature_state: 'SIGNED',
      contract_date: TODAY,
    });

    for (const attempt of [
      () => call('patch', `${ORDERS}/${orderId}`, owner, { color: 'Red' }),
      () => call('patch', `${ORDERS}/${orderId}`, owner, { options: [] }),
      () => giveTo(orderId, customer.id, { agreed_price_gross: 33000 }),
      () => upload(orderId, pdf('second')),
    ]) {
      const refused = await attempt().expect(409);
      expect(refused.body.code).toMatch(/SIGNED/);
    }
    // Salesperson and deposit note are not signed: they change without a new signature.
    const noted = await giveTo(orderId, customer.id, {
      deposit_note: '1000 by transfer',
    }).expect(200);
    expect(noted.body).toMatchObject({
      deposit_note: '1000 by transfer',
      signature_state: 'SIGNED',
    });
    // List price, expected price and the unchanged form are not part of the lock.
    await call('patch', `${ORDERS}/${orderId}`, owner, {
      make: 'Volkswagen',
      options: [{ code: 'PDC', text: 'Parking sensors', list_price_net: 450 }],
      list_price_net: 30000,
      expected_purchase_price_net: 24000,
    }).expect(200);
    await call('post', `${ORDERS}/${orderId}/reopen`, owner, {
      reason: ' ',
    }).expect(400);

    const reopened = await call('post', `${ORDERS}/${orderId}/reopen`, owner, {
      reason: 'Price renegotiated',
    }).expect(201);
    expect(reopened.body.signature_state).toBe('REOPENED');
    expect(reopened.body.customer_changes[0]).toMatchObject({
      kind: 'REOPENED',
      reason: 'Price renegotiated',
    });
    await giveTo(orderId, customer.id, { agreed_price_gross: 33000 }).expect(
      200,
    );
    const again = (await upload(orderId, pdf('second')).expect(201)).body;
    expect(again.signature_state).toBe('SIGNED');
    expect(again.documents.map((d: { version: number }) => d.version)).toEqual([
      2, 1,
    ]);

    const old = await download(orderId, again.documents[1].id).expect(200);
    expect(old.body).toEqual(pdf('first'));
    expect(old.headers['content-disposition']).toContain(
      `${again.order_number}-v1.pdf`,
    );
  });

  it('stores only a PDF of a customer order, signed today at the latest', async () => {
    const stock = await createOrder();
    const missing = await upload(stock.id, pdf('x')).expect(400);
    expect(missing.body.code).toBe('VEHICLE_ORDER_CUSTOMER_MISSING');

    const { orderId } = await customerOrder();
    const image = await upload(
      orderId,
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    ).expect(415);
    expect(image.body.code).toBe('VEHICLE_ORDER_DOCUMENT_NOT_PDF');
    const future = await upload(
      orderId,
      pdf('x'),
      addCalendarDays(TODAY, 1),
    ).expect(400);
    expect(future.body.code).toBe('VEHICLE_ORDER_SIGNING_DATE_IN_FUTURE');
  });

  it('withdraws to a stock order only after the noted deposit was checked; the old customer stays in the history', async () => {
    const { customer, orderId } = await customerOrder({
      deposit_note: '1000 by transfer',
    });
    await upload(orderId, pdf('withdrawn')).expect(201);
    await withdraw(orderId, { reason: ' ' }).expect(400);
    const unchecked = await withdraw(orderId).expect(400);
    expect(unchecked.body.code).toBe('VEHICLE_ORDER_DEPOSIT_UNCHECKED');

    const after = (
      await withdraw(orderId, {
        reason: 'Finance refused',
        deposit_checked: true,
      }).expect(201)
    ).body;

    expect(after).toMatchObject({
      status: 'DRAFT',
      customer_id: null,
      customer_name: null,
      agreed_price_gross: null,
      contract_date: null,
      deposit_note: null,
      signature_state: 'NONE',
    });
    expect(after.customer_changes[0]).toMatchObject({
      kind: 'WITHDRAWN',
      customer_id: customer.id,
      reason: 'Finance refused',
    });
    expect(after.documents).toHaveLength(1);
    const next = await createCustomer();
    await giveTo(orderId, next.id).expect(200);
  });

  it('cancels an order with a noted deposit only after it was checked', async () => {
    const { orderId } = await customerOrder({ deposit_note: '500 cash' });
    const cancel = (body: object) =>
      call('post', `${ORDERS}/${orderId}/cancel`, owner, {
        reason: 'Model discontinued',
        ...body,
      });

    const unchecked = await cancel({}).expect(400);
    expect(unchecked.body.code).toBe('VEHICLE_ORDER_DEPOSIT_UNCHECKED');
    await cancel({ deposit_checked: true }).expect(201);
  });

  it('ends the customer part when the order is cancelled at the supplier', async () => {
    const { customer, orderId } = await customerOrder();

    const cancelled = await call('post', `${ORDERS}/${orderId}/cancel`, owner, {
      reason: 'Model discontinued',
    }).expect(201);

    expect(cancelled.body).toMatchObject({
      status: 'CANCELLED',
      customer_id: null,
    });
    expect(cancelled.body.customer_changes[0]).toMatchObject({
      kind: 'CANCELLED',
      customer_id: customer.id,
    });
  });

  it('refuses the customer actions for accounting and technicians and hides the order from another tenant', async () => {
    const { orderId, customer } = await customerOrder();
    const signed = (await upload(orderId, pdf('roles')).expect(201)).body;
    const documentId = signed.documents[0].id;

    for (const bearer of [bearers.ACCOUNTING, bearers.TECH]) {
      await call('put', `${ORDERS}/${orderId}/customer`, bearer, {
        customer_id: customer.id,
        agreed_price_gross: 1,
      }).expect(403);
      await call('post', `${ORDERS}/${orderId}/withdraw`, bearer, {
        reason: 'x',
      }).expect(403);
      await call('post', `${ORDERS}/${orderId}/reopen`, bearer, {
        reason: 'x',
      }).expect(403);
      await upload(orderId, pdf('x'), TODAY, bearer).expect(403);
    }
    await download(orderId, documentId, bearers.ACCOUNTING).expect(200);
    await download(orderId, documentId, bearers.TECH).expect(403);
    await download(
      orderId,
      documentId,
      `Bearer ${suite.otherAuthToken}`,
    ).expect(404);
  });

  describe('customer data', () => {
    /** The audit log keeps IDs; the free text about the customer must never reach it. */
    async function expectNotInAuditLog(orderId: string, ...texts: string[]) {
      const rows = await suite.prisma.auditLog.findMany({
        where: { tenant_id: suite.tenantId, entity_id: orderId },
      });
      expect(rows.length).toBeGreaterThan(0);
      for (const text of texts) {
        expect(JSON.stringify(rows)).not.toContain(text);
      }
    }

    /** A customer who signed, then withdrew: only the history still names them. */
    async function formerCustomer() {
      const made = await customerOrder({ deposit_note: 'former-note' });
      await upload(made.orderId, pdf(`former-${made.customer.id}`)).expect(201);
      await withdraw(made.orderId, {
        reason: 'former-reason',
        deposit_checked: true,
      }).expect(201);
      return made;
    }

    it('exports the order with its signed PDF, also for a former customer and without the next one', async () => {
      const current = await customerOrder();
      await upload(current.orderId, pdf('current')).expect(201);
      const former = await formerCustomer();
      const next = await createCustomer('Nachfolger');
      await giveTo(former.orderId, next.id, {
        agreed_price_gross: 99999,
      }).expect(200);
      const exported = async (id: string) =>
        (await call('get', `/api/customers/${id}/art15-export`).expect(200))
          .body.vehicle_orders;

      const [own] = await exported(current.customer.id);
      expect(own).toMatchObject({
        order_number: current.order.order_number,
        agreed_price_gross: '34800',
        history: [expect.objectContaining({ kind: 'ASSIGNED' })],
      });
      expect(
        Buffer.from(own.signed_orders[0].content_base64, 'base64'),
      ).toEqual(pdf('current'));

      const [old] = await exported(former.customer.id);
      expect(old.order_number).toBe(former.order.order_number);
      expect(old).not.toHaveProperty('agreed_price_gross');
      expect(old.history.map((h: { kind: string }) => h.kind)).toEqual([
        'ASSIGNED',
        'WITHDRAWN',
      ]);
      expect(
        Buffer.from(old.signed_orders[0].content_base64, 'base64'),
      ).toEqual(pdf(`former-${former.customer.id}`));
      expect(JSON.stringify(old)).not.toContain('99999');
    });

    it('refuses the erasure of a customer with an open order and names the order', async () => {
      const { customer, order } = await customerOrder();

      const refused = await call(
        'post',
        `/api/customers/${customer.id}/erase`,
        owner,
        {},
      ).expect(409);
      expect(refused.body.code).toBe('CUSTOMER_ERASURE_BLOCKED');

      const status = await call(
        'get',
        `/api/customers/${customer.id}/erasure-status`,
      ).expect(200);
      expect(status.body.blockers.items).toEqual([
        expect.objectContaining({
          category: 'OPEN_VEHICLE_ORDER',
          reference: order.order_number,
        }),
      ]);
    });

    it('erases a former customer: the history keeps the ID and loses the free text', async () => {
      const { customer, orderId } = await formerCustomer();

      await call(
        'post',
        `/api/customers/${customer.id}/erase`,
        owner,
        {},
      ).expect(201);

      const after = (await call('get', `${ORDERS}/${orderId}`).expect(200))
        .body;
      await expectNotInAuditLog(orderId, 'former-note');
      for (const change of after.customer_changes) {
        expect(change).toMatchObject({
          customer_id: customer.id,
          customer_name: 'Anonymisiert Kunde',
          reason: null,
        });
      }
      const erased = await giveTo(orderId, customer.id).expect(409);
      expect(erased.body.code).toBe('VEHICLE_ORDER_CUSTOMER_ERASED');
    });

    it('erases the free text of a cancelled order of a customer', async () => {
      const { customer, orderId } = await customerOrder({
        deposit_note: 'cancel-note',
      });
      await call('post', `${ORDERS}/${orderId}/cancel`, owner, {
        reason: 'cancel-reason',
        deposit_checked: true,
      }).expect(201);

      await call(
        'post',
        `/api/customers/${customer.id}/erase`,
        owner,
        {},
      ).expect(201);

      const after = (await call('get', `${ORDERS}/${orderId}`).expect(200))
        .body;
      expect(after.cancel_reason).not.toContain('cancel-reason');
      await expectNotInAuditLog(orderId, 'cancel-reason', 'cancel-note');
    });

    it('refuses to delete a current or former customer of an order', async () => {
      const current = await customerOrder();
      const former = await formerCustomer();

      for (const { customer } of [current, former]) {
        await call('delete', `/api/customers/${customer.id}`).expect(400);
      }
      await call(
        'delete',
        `/api/customers/${(await createCustomer()).id}`,
      ).expect(200);
    });

    it('moves the order, its history and its PDF to the target of a merge, also for a former customer', async () => {
      const current = await customerOrder();
      await upload(current.orderId, pdf('merge')).expect(201);
      const former = await formerCustomer();
      const target = await createCustomer('Ziel');

      for (const source of [current.customer.id, former.customer.id]) {
        await call('post', `/api/customers/${source}/merge`, owner, {
          targetCustomerId: target.id,
        }).expect(200);
      }

      const moved = (
        await call('get', `${ORDERS}/${current.orderId}`).expect(200)
      ).body;
      expect(moved.customer_id).toBe(target.id);
      expect(moved.customer_changes[0].customer_id).toBe(target.id);
      const old = (await call('get', `${ORDERS}/${former.orderId}`).expect(200))
        .body;
      expect(
        old.customer_changes.map((c: { customer_id: string }) => c.customer_id),
      ).toEqual([target.id, target.id]);
      expect(
        await suite.prisma.vehicleOrderDocument.count({
          where: { tenant_id: suite.tenantId, customer_id: target.id },
        }),
      ).toBe(2);
    });

    it('blocks the undo of a customer import for a current and a former customer of an order', async () => {
      const current = await customerOrder();
      const former = await formerCustomer();
      const free = await createCustomer();

      const result = await checkEntitiesUndoEligibility(
        suite.prisma,
        suite.tenantId,
        'CUSTOMER',
        [current.customer.id, former.customer.id, free.id],
        new Date(),
      );

      for (const { customer } of [current, former]) {
        expect(result.get(customer.id)).toMatchObject({
          status: 'BLOCKED',
          reason: UNDO_BLOCKED_REASONS.DOWNSTREAM_VEHICLE_ORDER,
        });
      }
      expect(result.get(free.id)?.status).toBe('ELIGIBLE');
    });
  });
});
