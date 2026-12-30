import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

describe('Cancel mail for orders from an online booking (AUT-3784 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let foreign: TestTenantResult | undefined;
  let tenantId: string;
  let siteId: string;
  let typeId: string;
  let bayId: string;
  let adminToken: string;
  let foreignToken: string;
  let slot = 0;

  const headers = () => ({
    Authorization: `Bearer ${adminToken}`,
    'x-tenant-id': tenantId,
    'x-site-id': siteId,
  });

  /** Accepts a held online request and returns the order it created. */
  async function acceptedOrder(): Promise<{ orderId: string; email: string }> {
    const id = randomUUID();
    const email = `hold-${id}@example.com`;
    slot += 1;
    const start = new Date(Date.now() + (7 + slot) * DAY_MS);
    start.setUTCHours(9, 0, 0, 0);
    await prisma.workshopBookingRequest.create({
      data: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        status: 'HELD',
        appointment_type_id: typeId,
        customer_name: `Erika Beispiel ${slot}`,
        email,
        email_normalized: email,
        plate: `W ${slot} AB`,
        plate_normalized: `W${id.slice(0, 6).toUpperCase()}`,
        phone: `+43 660 ${1000000 + slot}`,
        vehicle_label: 'VW Golf',
        locale: 'de',
        verified_at: new Date(),
        bay_id: bayId,
        scheduled_start_at: start,
        scheduled_end_at: new Date(start.getTime() + HOUR_MS),
        hold_expires_at: new Date(Date.now() + 6 * HOUR_MS),
        pending_expires_at: new Date(Date.now() + 15 * 60_000),
      },
    });
    const response = await request(app.getHttpServer())
      .post(`/api/online-booking/requests/${id}/accept`)
      .set(headers())
      .send({})
      .expect(200);
    return { orderId: (response.body as { orderId: string }).orderId, email };
  }

  /** A planned appointment taken on the phone: no online request (AUT-4148). */
  async function phoneOrder(
    contactEmailOk: boolean,
  ): Promise<{ orderId: string; email: string }> {
    const orderId = randomUUID();
    const email = `phone-${orderId}@example.com`;
    slot += 1;
    const start = new Date(Date.now() + (7 + slot) * DAY_MS);
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Max',
        last_name: `Telefon ${slot}`,
        email,
        contact_email_ok: contactEmailOk,
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-4148-${orderId}`,
      },
    });
    await prisma.workshopOrder.create({
      data: {
        id: orderId,
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-4148-${slot}`,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        status: 'SCHEDULED',
        bay_id: bayId,
        scheduled_start_at: start,
        scheduled_end_at: new Date(start.getTime() + HOUR_MS),
      },
    });
    return { orderId, email };
  }

  const preview = (orderId: string) =>
    request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/cancel-preview`)
      .set(headers());

  const cancel = (orderId: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/cancel`)
      .set(headers())
      .send({ reason: 'DUPLICATE', ...body });

  const cancelMails = (orderId: string) =>
    prisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        event_type: 'WORKSHOP_APPOINTMENT_CANCELLED',
      },
    });

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut3784');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: true },
    });
    await prisma.workshopOnlineBookingSettings.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        public_slug: `aut3784-${randomUUID().slice(0, 8)}`,
      },
    });
    typeId = (
      await prisma.workshopAppointmentType.create({
        data: {
          tenant_id: tenantId,
          name: 'Hour',
          default_duration_minutes: 60,
          is_online_bookable: true,
        },
      })
    ).id;
    bayId = (
      await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          name: 'Bay 1',
          sort_order: 1,
        },
      })
    ).id;
    const authService = app.get(AuthService);
    adminToken = createTestAuthToken(authService, tenant, { role: 'ADMIN' });
    foreign = await createTestTenant(basePrisma, 'aut3784b');
    foreignToken = createTestAuthToken(authService, foreign, {
      role: 'ADMIN',
    });
  });

  afterAll(async () => {
    for (const id of [tenantId, foreign?.tenantId]) {
      if (id) await cleanupTestTenantGraph(basePrisma, id);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('WHEN the order has a future online appointment THEN the preview names the confirmed address', async () => {
    const { orderId, email } = await acceptedOrder();
    const response = await preview(orderId).expect(200);
    expect(response.body).toMatchObject({ customerNotice: { email } });
  });

  it('WHEN cancelled with the box ticked, twice at once THEN exactly one mail with the message is queued', async () => {
    const { orderId, email } = await acceptedOrder();
    const body = { notifyCustomer: true, customerMessage: 'Hebebühne defekt.' };

    const results = await Promise.all([
      cancel(orderId, body),
      cancel(orderId, body),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const mails = await cancelMails(orderId);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({
      channel: 'EMAIL',
      status: 'PENDING',
      recipient_email: email,
    });
    expect(mails[0].subject).toContain('Termin abgesagt');
    expect(mails[0].body).toContain('Hebebühne defekt.');
    await cancel(orderId, body).expect(409);
    expect(await cancelMails(orderId)).toHaveLength(1);
  });

  it('WHEN cancelled without the box THEN no cancel mail is queued', async () => {
    const { orderId } = await acceptedOrder();
    await cancel(orderId, {}).expect(200);
    expect(await cancelMails(orderId)).toHaveLength(0);
  });

  it('WHEN the appointment has passed THEN nothing is offered and a requested mail refuses the cancel', async () => {
    const { orderId } = await acceptedOrder();
    await prisma.workshopOrder.updateMany({
      where: { id: orderId, tenant_id: tenantId },
      data: { scheduled_start_at: new Date(Date.now() - HOUR_MS) },
    });

    const offered = await preview(orderId).expect(200);
    expect(offered.body).toMatchObject({ customerNotice: null });
    const refused = await cancel(orderId, { notifyCustomer: true }).expect(422);
    expect(refused.body).toMatchObject({
      code: 'WORKSHOP_CANCEL_NOTICE_UNAVAILABLE',
    });

    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
    });
    expect(order.status).toBe('SCHEDULED');
    expect(await cancelMails(orderId)).toHaveLength(0);
  });

  it('WHEN a phone appointment is cancelled with the box ticked THEN the customer of the order gets one mail', async () => {
    const { orderId, email } = await phoneOrder(true);
    const offered = await preview(orderId).expect(200);
    expect(offered.body).toMatchObject({ customerNotice: { email } });

    await cancel(orderId, {
      notifyCustomer: true,
      customerMessage: 'Wir melden uns.',
    }).expect(200);

    const mails = await cancelMails(orderId);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({
      channel: 'EMAIL',
      status: 'PENDING',
      recipient_email: email,
    });
    expect(mails[0].subject).toContain('Terminabsage');
    expect(mails[0].body).toContain('Wir melden uns.');
  });

  it('WHEN a phone appointment is cancelled without the box THEN no mail is queued', async () => {
    const { orderId } = await phoneOrder(true);
    await cancel(orderId, {}).expect(200);
    expect(await cancelMails(orderId)).toHaveLength(0);
  });

  it('WHEN the address is not confirmed THEN the preview asks for a call and a requested mail refuses the cancel', async () => {
    const { orderId } = await phoneOrder(false);
    const offered = await preview(orderId).expect(200);
    expect(offered.body).toMatchObject({ customerNotice: { email: null } });
    await cancel(orderId, { notifyCustomer: true }).expect(422);
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
    });
    expect(order.status).toBe('SCHEDULED');
    expect(await cancelMails(orderId)).toHaveLength(0);
  });

  it('WHEN another tenant asks for the order THEN preview and cancel are not found and no mail is queued', async () => {
    const { orderId } = await acceptedOrder();
    const foreignHeaders = {
      Authorization: `Bearer ${foreignToken}`,
      'x-tenant-id': foreign!.tenantId,
    };
    await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/cancel-preview`)
      .set(foreignHeaders)
      .expect(404);
    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/cancel`)
      .set(foreignHeaders)
      .send({ reason: 'DUPLICATE', notifyCustomer: true })
      .expect(404);
    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/reopen-cancelled`)
      .set(foreignHeaders)
      .expect(404);
    expect(await cancelMails(orderId)).toHaveLength(0);
  });
});
