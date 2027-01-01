import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { WorkshopOrderStatus } from '@prisma/client';
import request from 'supertest';
import { withPhoneDigits } from '../src/customer/customer-phone.util.js';
import { bookingPlateKey } from '../src/online-booking/online-booking-normalize.js';
import { withPlateNormalized } from '../src/vehicle/vehicle-plate.util.js';
import { AuthService } from '../src/auth/auth.service.js';
import { OnlineBookingNotificationService } from '../src/online-booking/online-booking-notification.service.js';
import { OnlineBookingRequestExpiryService } from '../src/online-booking/online-booking-request-expiry.service.js';
import { DashboardRealtimeService } from '../src/dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkshopPlannerService } from '../src/workshop/workshop-planner.service.js';
import { zonedWallClockToUtc } from '../src/workshop/workshop-planner.time.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

type Notice = { requestId: string; reason?: string };

/** Records every call into the N1-5 mail hook and lets it run through. */
function spyOnNotifications(service: OnlineBookingNotificationService) {
  const accepted: Notice[] = [];
  const rejected: Notice[] = [];
  const acceptedFn = service.enqueueAcceptedInTx.bind(service);
  const rejectedFn = service.enqueueRejectedInTx.bind(service);
  jest.spyOn(service, 'enqueueAcceptedInTx').mockImplementation((tx, input) => {
    accepted.push({ requestId: input.requestId });
    return acceptedFn(tx, input);
  });
  jest.spyOn(service, 'enqueueRejectedInTx').mockImplementation((tx, input) => {
    rejected.push({ requestId: input.requestId, reason: input.reason });
    return rejectedFn(tx, input);
  });
  return { accepted, rejected };
}

describe('Accept or reject booking requests and expiry cron (AUT-1153 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let tenantId: string;
  let siteId: string;
  let typeId: string;
  let bayId: string;
  let otherSiteId: string;
  let foreignBayId: string;
  let foreignTenantId: string | undefined;
  let adminToken: string;
  let salesToken: string;
  let techToken: string;
  let notifier: ReturnType<typeof spyOnNotifications>;
  let dayCounter = 0;
  let phoneCounter = 1000000;

  const headers = (token: string) => ({
    Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`,
    'x-tenant-id': tenantId,
    'x-site-id': siteId,
  });
  const post = (token: string, path: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(`/api/online-booking/requests/${path}`)
      .set(headers(token))
      .send(body);

  /** A distinct future weekday at 10:00 Vienna per call, so holds of different tests never collide. */
  function nextWindow(): { start: Date; end: Date } {
    const day = new Date(Date.now() + 2 * DAY_MS);
    let remaining = (dayCounter += 1);
    while (remaining > 0 || [0, 6].includes(day.getUTCDay())) {
      day.setUTCDate(day.getUTCDate() + 1);
      if (![0, 6].includes(day.getUTCDay())) {
        remaining -= 1;
      }
    }
    const start = zonedWallClockToUtc(
      'Europe/Vienna',
      day.getUTCFullYear(),
      day.getUTCMonth() + 1,
      day.getUTCDate(),
      10,
      0,
    );
    return { start, end: new Date(start.getTime() + HOUR_MS) };
  }

  async function heldRequest(
    options: {
      window?: { start: Date; end: Date };
      holdExpiresInMs?: number;
      status?: 'HELD' | 'ACCEPTED';
      phone?: string;
      plateNormalized?: string;
      customerName?: string;
    } = {},
  ): Promise<{ id: string; window: { start: Date; end: Date } }> {
    const window = options.window ?? nextWindow();
    const id = randomUUID();
    await prisma.workshopBookingRequest.create({
      data: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        status: options.status ?? 'HELD',
        appointment_type_id: typeId,
        // Unique like the phone: a same name is a candidate too (AUT-3780).
        customer_name:
          options.customerName ?? `Erika Beispiel${id.slice(0, 8)}`,
        email: `hold-${id}@example.com`,
        email_normalized: `hold-${id}@example.com`,
        plate: 'W 123 AB',
        plate_normalized:
          options.plateNormalized ?? `W${id.slice(0, 6).toUpperCase()}`,
        // Unique per request: customers created by earlier accepts must not match later requests by phone.
        phone: options.phone ?? `+43 660 ${(phoneCounter += 1)}`,
        vehicle_label: 'VW Golf',
        message: 'Brake noise',
        locale: 'de',
        verified_at: new Date(),
        bay_id: bayId,
        scheduled_start_at: window.start,
        scheduled_end_at: window.end,
        hold_expires_at: new Date(
          Date.now() + (options.holdExpiresInMs ?? 6 * HOUR_MS),
        ),
        pending_expires_at: new Date(Date.now() + 15 * 60_000),
      },
    });
    return { id, window };
  }

  async function slotIsFree(window: { start: Date; end: Date }) {
    return runWithTenantContext(
      tenantId,
      async () => {
        const planner = app.get(WorkshopPlannerService);
        const result = await planner.listAvailableSlots({
          tenantId,
          siteId,
          from: new Date(window.start.getTime() - HOUR_MS).toISOString(),
          to: new Date(window.end.getTime() + HOUR_MS).toISOString(),
          durationMinutes: 60,
        });
        return result.slots.some(
          (slot) => slot.startAt.getTime() === window.start.getTime(),
        );
      },
      { userId: tenant.firebaseUid, activeSiteId: siteId },
    );
  }

  const holdsOnBay = (window: { start: Date; end: Date }) =>
    prisma.workshopBookingRequest.count({
      where: {
        tenant_id: tenantId,
        bay_id: bayId,
        status: 'HELD',
        scheduled_start_at: window.start,
      },
    });

  async function expectStatus(id: string, status: string) {
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored.status).toBe(status);
  }

  const orderCount = () =>
    prisma.workshopOrder.count({ where: { tenant_id: tenantId } });

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    notifier = spyOnNotifications(app.get(OnlineBookingNotificationService));
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut1153');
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
        public_slug: `aut1153-${randomUUID().slice(0, 8)}`,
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
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenantId },
      select: { legal_entity_id: true },
    });
    otherSiteId = (
      await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: mainSite.legal_entity_id,
          code: 'AUT1887-2',
          name: 'Second site',
          timezone: 'Europe/Vienna',
          holiday_country_iso: 'AT',
          is_active: true,
        },
      })
    ).id;
    const foreignTenant = await createTestTenant(basePrisma, 'aut1887b');
    foreignTenantId = foreignTenant.tenantId;
    foreignBayId = (
      await createTenantAwarePrisma(basePrisma, foreignTenantId).bay.create({
        data: {
          tenant_id: foreignTenantId,
          site_id: await resolveTestMainSiteId(basePrisma, foreignTenantId),
          name: 'Foreign bay',
          sort_order: 1,
        },
      })
    ).id;
    const authService = app.get(AuthService);
    adminToken = createTestAuthToken(authService, tenant, { role: 'ADMIN' });
    salesToken = await createMemberBearer(
      basePrisma,
      authService,
      tenant,
      'SALES',
    );
    techToken = await createMemberBearer(
      basePrisma,
      authService,
      tenant,
      'TECH',
    );
    // Member users start without an active site; the staff routes need one.
    const members = await basePrisma.user.findMany({
      where: { active_tenant_id: tenantId, active_site_id: null },
      select: { id: true },
    });
    const siteScoped = createTenantAwarePrisma(basePrisma, tenantId);
    for (const member of members) {
      await siteScoped.siteMembership.create({
        data: { tenant_id: tenantId, user_id: member.id, site_id: siteId },
      });
      await basePrisma.user.update({
        where: { id: member.id },
        data: { active_site_id: siteId },
      });
    }
  });

  afterAll(async () => {
    if (foreignTenantId) {
      await cleanupTestTenantGraph(basePrisma, foreignTenantId);
    }
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('Scenario 1: WHEN an advisor accepts a valid hold THEN a SCHEDULED order exists, the hold is consumed and the bay is occupied by that order', async () => {
    const { id, window } = await heldRequest();
    expect(await slotIsFree(window)).toBe(false);
    const before = await orderCount();

    const res = await post(salesToken, `${id}/accept`).expect(200);
    const orderId = (res.body as { orderId: string }).orderId;
    expect(res.body).toMatchObject({ requestId: id, status: 'ACCEPTED' });
    expect(await orderCount()).toBe(before + 1);

    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
    });
    expect(res.body).toMatchObject({ orderNumber: order.order_number });
    expect(order).toMatchObject({
      status: 'SCHEDULED',
      bay_id: bayId,
      site_id: siteId,
      online_booking_request_id: id,
      // AUT-1815: nobody measured km or fuel yet, so they are not captured (null), not 0.
      odometer: null,
      fuel_level: null,
    });
    expect(order.scheduled_start_at?.toISOString()).toBe(
      window.start.toISOString(),
    );
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored.status).toBe('ACCEPTED');
    expect(stored.decided_at).not.toBeNull();
    const salesUser = await prisma.user.findFirstOrThrow({
      where: {
        firebaseUid: `e2e-sales-${tenantId}`,
        active_tenant_id: tenantId,
      },
    });
    expect(stored.decided_by_user_id).toBe(salesUser.id);
    const audit = await prisma.auditLog.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: 'WorkshopBookingRequest',
        entity_id: id,
      },
    });
    expect(audit).toMatchObject({
      action: 'UPDATE',
      after: expect.objectContaining({
        status: 'ACCEPTED',
        decided_by_user_id: salesUser.id,
      }),
    });
    expect(await slotIsFree(window)).toBe(false);
    expect(notifier.accepted.map((n) => n.requestId)).toContain(id);

    const list = await request(app.getHttpServer())
      .get('/api/online-booking/requests')
      .set(headers(salesToken))
      .expect(200);
    expect(
      (list.body as { items: Array<{ id: string }> }).items.map((i) => i.id),
    ).not.toContain(id);

    const again = await post(salesToken, `${id}/accept`).expect(409);
    // AUT-1893: names the order a colleague made.
    expect(again.body.code).toBe('ONLINE_BOOKING_REQUEST_ACCEPTED');
    expect(again.body.orderNumber).toEqual(expect.any(String));
    expect(again.body.orderId).toEqual(expect.any(String));
    expect(await orderCount()).toBe(before + 1);
  });

  it('AUT-1882: WHEN a new vehicle is created from the request THEN make, model and year are not invented from the free text or the appointment date', async () => {
    const { id } = await heldRequest();
    const res = await post(salesToken, `${id}/accept`).expect(200);
    const orderId = (res.body as { orderId: string }).orderId;
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
      select: { vehicle: true },
    });
    expect(order.vehicle).toMatchObject({ make: '', model: '', year: 0 });
  });

  it('AUT-1884: WHEN a request is accepted THEN the order has a task named after the appointment type with its duration and the detail shows the online origin', async () => {
    const { id } = await heldRequest();
    const res = await post(salesToken, `${id}/accept`).expect(200);
    const orderId = (res.body as { orderId: string }).orderId;
    const tasks = await prisma.workshopTask.findMany({
      where: { workshop_order_id: orderId, tenant_id: tenantId },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: 'Hour', mechanic_notes: '60 min' });

    const detail = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}`)
      .set(headers(salesToken))
      .expect(200);
    expect(detail.body.onlineBookingRequest).toMatchObject({
      appointmentTypeName: 'Hour',
      message: 'Brake noise',
      vehicleLabel: 'VW Golf',
    });
    expect(typeof detail.body.onlineBookingRequest.receivedAt).toBe('string');
  });

  it('AUT-1884: WHEN a §57a request is accepted THEN the order gets the same §57a task and checklist as the Pickerl path', async () => {
    const template =
      (await prisma.inspectionTemplate.findFirst({
        where: {
          tenant_id: tenantId,
          code: 'PICKERL_57A_PREP',
          version: 1,
          is_active: true,
        },
      })) ??
      (await prisma.inspectionTemplate.create({
        data: {
          tenant_id: tenantId,
          code: 'PICKERL_57A_PREP',
          title: '§57a preparation',
          version: 1,
          is_active: true,
          items: {
            create: [
              {
                code: 'LIGHTS',
                label: 'Lights',
                response_type: 'PASS_FAIL',
                sort_order: 1,
                is_required: true,
                is_active: true,
              },
            ],
          },
        },
      }));
    const type57a = await prisma.workshopAppointmentType.create({
      data: {
        tenant_id: tenantId,
        name: '§57a-Begutachtung',
        seed_key: 'inspection_57a',
        default_duration_minutes: 60,
        is_online_bookable: true,
      },
    });
    const { id } = await heldRequest();
    await prisma.workshopBookingRequest.updateMany({
      where: { id, tenant_id: tenantId },
      data: { appointment_type_id: type57a.id },
    });
    const res = await post(salesToken, `${id}/accept`).expect(200);
    const orderId = (res.body as { orderId: string }).orderId;
    const tasks = await prisma.workshopTask.findMany({
      where: { workshop_order_id: orderId, tenant_id: tenantId },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      title: '§57a Begutachtung',
      mechanic_notes: '60 min',
    });
    const inspections = await prisma.workshopInspection.findMany({
      where: { workshop_task_id: tasks[0].id, tenant_id: tenantId },
    });
    expect(inspections).toHaveLength(1);
    expect(inspections[0].inspection_template_id).toBe(template.id);
  });

  it('Scenario 2: WHEN an advisor rejects a hold THEN no order is created and the slot is free again', async () => {
    const { id, window } = await heldRequest();
    expect(await slotIsFree(window)).toBe(false);
    const before = await orderCount();

    const res = await post(adminToken, `${id}/reject`, {
      reason: 'NO_CAPACITY',
    }).expect(200);
    expect(res.body).toMatchObject({
      requestId: id,
      status: 'REJECTED',
      orderId: null,
    });
    expect(await orderCount()).toBe(before);
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored).toMatchObject({ status: 'REJECTED', reason: 'NO_CAPACITY' });
    expect(await slotIsFree(window)).toBe(true);
    const decider = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid, active_tenant_id: tenantId },
    });
    expect(stored.decided_by_user_id).toBe(decider.id);
    const audit = await prisma.auditLog.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: 'WorkshopBookingRequest',
        entity_id: id,
      },
    });
    expect(audit).toMatchObject({ action: 'UPDATE' });
    expect(notifier.rejected).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ requestId: id, reason: 'NO_CAPACITY' }),
      ]),
    );

    await post(adminToken, `${id}/reject`, { reason: 'NO_CAPACITY' }).expect(
      409,
    );
    await post(adminToken, `${randomUUID()}/reject`, {
      reason: 'OTHER',
      note: 'Bitte rufen Sie uns an.',
    }).expect(404);
    await post(adminToken, `${id}/reject`, { reason: 'EXPIRED' }).expect(400);
  });

  it('AUT-1888: WHEN an advisor rejects with a note THEN the note is trimmed into the mail; OTHER without a note or a note over 300 characters is a 400 and the hold stays', async () => {
    const { id } = await heldRequest();
    const missing = await post(adminToken, `${id}/reject`, {
      reason: 'OTHER',
      note: '   ',
    }).expect(400);
    expect(missing.body).toMatchObject({
      code: 'ONLINE_BOOKING_REJECT_NOTE_REQUIRED',
    });
    await post(adminToken, `${id}/reject`, {
      reason: 'NO_CAPACITY',
      note: 'x'.repeat(301),
    }).expect(400);
    expect(
      await prisma.notificationOutbox.count({
        where: { tenant_id: tenantId, source_entity_id: id },
      }),
    ).toBe(0);

    await post(adminToken, `${id}/reject`, {
      reason: 'OTHER',
      note: '  Reifenwechsel nur mit eingelagerten Reifen, bitte melden.  ',
    }).expect(200);
    const mail = await prisma.notificationOutbox.findFirstOrThrow({
      where: { tenant_id: tenantId, source_entity_id: id },
    });
    expect(mail.event_type).toBe('ONLINE_BOOKING_REJECTED');
    expect(mail.body).toContain(
      'Reifenwechsel nur mit eingelagerten Reifen, bitte melden.',
    );
  });

  it('Scenario 3: WHEN the hold expired THEN accept returns a client-safe 409 and no order is created', async () => {
    const { id } = await heldRequest({ holdExpiresInMs: -60_000 });
    const before = await orderCount();

    const res = await post(salesToken, `${id}/accept`).expect(409);
    // AUT-1893: names the reason, a lapsed hold.
    expect(res.body.code).toBe('ONLINE_BOOKING_REQUEST_EXPIRED');
    expect(await orderCount()).toBe(before);
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored.status).toBe('HELD');
  });

  it('Scenario 3 / anti-criterion: WHEN the bay was taken before accept THEN accept re-checks the booking guard, returns 409 and creates no order', async () => {
    const { id, window } = await heldRequest({ holdExpiresInMs: HOUR_MS });
    // The bay is taken by an order that appeared without going through the hold guard (e.g. a data fix).
    const customer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Blocker', last_name: 'Kunde' },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'Audi',
        model: 'A4',
        year: 2020,
      },
    });
    await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-AUT1153-${randomUUID().slice(0, 8)}`,
        status: 'SCHEDULED',
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        bay_id: bayId,
        odometer: 0,
        fuel_level: 0,
        scheduled_start_at: window.start,
        scheduled_end_at: window.end,
      },
    });
    const before = await orderCount();

    const res = await post(salesToken, `${id}/accept`).expect(409);
    expect(res.body.code).toBe('ONLINE_BOOKING_SLOT_TAKEN');
    expect(JSON.stringify(res.body)).not.toMatch(/WO-/);
    expect(await orderCount()).toBe(before);
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored.status).toBe('HELD');
    expect(
      await prisma.customer.count({
        where: { tenant_id: tenantId, email: `hold-${id}@example.com` },
      }),
    ).toBe(0);
  });

  async function createBay(
    name: string,
    options: { siteId?: string; active?: boolean } = {},
  ): Promise<string> {
    return (
      await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          site_id: options.siteId ?? siteId,
          name,
          sort_order: 9,
          is_active: options.active ?? true,
        },
      })
    ).id;
  }

  const otherSlot = (window: { start: Date; end: Date }) => ({
    start: new Date(window.start.getTime() + 2 * DAY_MS),
    end: new Date(window.end.getTime() + 2 * DAY_MS + HOUR_MS),
  });

  it('AUT-1887: WHEN an advisor accepts with another slot and bay THEN the order, the request and the mail carry the new window and the old hold is free', async () => {
    const { id, window } = await heldRequest();
    const otherBayId = await createBay('Bay 2');
    const other = otherSlot(window);

    const res = await post(salesToken, `${id}/accept`, {
      bayId: otherBayId,
      scheduledStartAt: other.start.toISOString(),
      scheduledEndAt: other.end.toISOString(),
    }).expect(200);
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: {
        id: (res.body as { orderId: string }).orderId,
        tenant_id: tenantId,
      },
    });
    expect(order).toMatchObject({
      status: 'SCHEDULED',
      bay_id: otherBayId,
      site_id: siteId,
      online_booking_request_id: id,
    });
    expect(order.scheduled_start_at?.toISOString()).toBe(
      other.start.toISOString(),
    );
    expect(order.scheduled_end_at?.toISOString()).toBe(other.end.toISOString());
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored).toMatchObject({ status: 'ACCEPTED', bay_id: otherBayId });
    expect(stored.scheduled_start_at?.toISOString()).toBe(
      other.start.toISOString(),
    );
    expect(await slotIsFree(window)).toBe(true);

    const mail = await prisma.notificationOutbox.findFirstOrThrow({
      where: { tenant_id: tenantId, source_entity_id: id },
    });
    expect(mail.event_type).toBe('ONLINE_BOOKING_ACCEPTED');
    const newDay = new Intl.DateTimeFormat('de-AT', {
      timeZone: 'Europe/Vienna',
      dateStyle: 'full',
    }).format(other.start);
    expect(mail.body).toContain(newDay);
    const newTime = new Intl.DateTimeFormat('de-AT', {
      timeZone: 'Europe/Vienna',
      timeStyle: 'short',
    }).format(other.start);
    expect(mail.body).toContain(newTime);
    // AUT-3791: the requested start survives, and subject and text name it next to the new one.
    expect(stored.requested_start_at?.toISOString()).toBe(
      window.start.toISOString(),
    );
    const when = (date: Date) =>
      new Intl.DateTimeFormat('de-AT', {
        timeZone: 'Europe/Vienna',
        dateStyle: 'full',
        timeStyle: 'short',
      }).format(date);
    for (const value of [mail.subject, mail.body]) {
      expect(value).toContain(when(window.start));
      expect(value).toContain(when(other.start));
    }
    expect(mail.body).toContain('nicht möglich');
    const history = await request(app.getHttpServer())
      .get(
        `/api/online-booking/requests/history?q=${encodeURIComponent(stored.email)}`,
      )
      .set(headers(salesToken))
      .expect(200);
    expect(
      (history.body as { items: Array<{ id: string }> }).items,
    ).toContainEqual(
      expect.objectContaining({
        id,
        slotStartAt: other.start.toISOString(),
        requestedStartAt: window.start.toISOString(),
      }),
    );
  });

  it('AUT-3791: WHEN the advisor picks the requested time again THEN the ordinary confirmation goes out and no requested start is stored', async () => {
    const { id, window } = await heldRequest();

    await post(salesToken, `${id}/accept`, {
      bayId: await createBay(`Same time ${randomUUID()}`),
      scheduledStartAt: window.start.toISOString(),
      scheduledEndAt: window.end.toISOString(),
    }).expect(200);

    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored.requested_start_at).toBeNull();
    const mail = await prisma.notificationOutbox.findFirstOrThrow({
      where: { tenant_id: tenantId, source_entity_id: id },
    });
    expect(mail.subject).toContain('Terminbestätigung');
    expect(mail.body).toContain('ist bestätigt');
    expect(mail.body).not.toContain('nicht möglich');
  });

  it('AUT-1887: WHEN the chosen slot is occupied THEN accept answers 409 with the slot-taken code, creates no order and the request stays HELD on its original slot', async () => {
    const { id, window } = await heldRequest();
    const blocker = await heldRequest({ window: otherSlot(window) });
    const before = await orderCount();

    const res = await post(salesToken, `${id}/accept`, {
      bayId,
      scheduledStartAt: otherSlot(window).start.toISOString(),
      scheduledEndAt: otherSlot(window).end.toISOString(),
    }).expect(409);
    expect(res.body.code).toBe('ONLINE_BOOKING_SLOT_TAKEN');
    expect(await orderCount()).toBe(before);
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored.status).toBe('HELD');
    expect(stored.scheduled_start_at?.toISOString()).toBe(
      window.start.toISOString(),
    );
    await expectStatus(blocker.id, 'HELD');
  });

  it.each([
    [
      'only a start',
      (w: { start: Date; end: Date }) => ({
        scheduledStartAt: w.start.toISOString(),
      }),
    ],
    [
      'a reversed window',
      (w: { start: Date; end: Date }) => ({
        scheduledStartAt: w.end.toISOString(),
        scheduledEndAt: w.start.toISOString(),
      }),
    ],
  ])(
    'AUT-1887: WHEN %s is sent THEN accept answers 400 and the request stays HELD',
    async (_name, body) => {
      const { id, window } = await heldRequest();
      await post(salesToken, `${id}/accept`, body(window)).expect(400);
      await expectStatus(id, 'HELD');
    },
  );

  it.each(['unknown', 'other-site', 'other-tenant', 'inactive'] as const)(
    'AUT-1887: WHEN the chosen bay is %s THEN accept answers 409 slot-taken, creates no order and the request stays HELD on its window',
    async (kind) => {
      const { id, window } = await heldRequest();
      const bays = {
        unknown: async () => randomUUID(),
        'other-site': () =>
          createBay(`Other site ${randomUUID()}`, { siteId: otherSiteId }),
        'other-tenant': async () => foreignBayId,
        inactive: () =>
          createBay(`Inactive ${randomUUID()}`, { active: false }),
      };
      const chosenBayId = await bays[kind]();
      const before = await orderCount();
      const res = await post(salesToken, `${id}/accept`, {
        bayId: chosenBayId,
        scheduledStartAt: window.start.toISOString(),
        scheduledEndAt: window.end.toISOString(),
      }).expect(409);
      expect(res.body.code).toBe('ONLINE_BOOKING_SLOT_TAKEN');
      expect(await orderCount()).toBe(before);
      const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
      });
      expect(stored).toMatchObject({ status: 'HELD', bay_id: bayId });
      expect(stored.scheduled_start_at?.toISOString()).toBe(
        window.start.toISOString(),
      );
    },
  );

  it('AUT-1887: WHEN a mechanic sends another slot THEN 403 and the request is untouched', async () => {
    const { id, window } = await heldRequest();
    await post(techToken, `${id}/accept`, {
      scheduledStartAt: otherSlot(window).start.toISOString(),
      scheduledEndAt: otherSlot(window).end.toISOString(),
    }).expect(403);
    await expectStatus(id, 'HELD');
  });

  it('Anti-criterion: WHEN the customer is blocked for orders THEN accept is refused, no order is created and the request stays HELD', async () => {
    const { id } = await heldRequest();
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Gesperrt',
        last_name: 'Kunde',
        email: `hold-${id}@example.com`,
        block_level: 'ALL',
        block_reason: 'Open debt',
      },
    });
    const before = await orderCount();

    const res = await post(salesToken, `${id}/accept`).expect(400);
    expect(res.body.code).toBe('CUSTOMER_BLOCKED_ORDERS');
    expect(await orderCount()).toBe(before);
    await expectStatus(id, 'HELD');
    await prisma.customer.update({
      where: { id: customer.id },
      data: { block_level: 'NONE', block_reason: null },
    });
  });

  it('AUT-1880: WHEN the e-mail differs but the phone matches an existing customer THEN accept answers 409 with candidates, creates no customer and keeps the request HELD', async () => {
    const phone = `+43 676 ${Math.floor(1000000 + Math.random() * 8999999)}`;
    const { id } = await heldRequest({ phone });
    const existing = await prisma.customer.create({
      data: withPhoneDigits({
        tenant_id: tenantId,
        first_name: 'Erika',
        last_name: 'Beispiel',
        email: `other-${id}@example.com`,
        phone,
      }),
    });
    const before = await orderCount();
    const customersBefore = await prisma.customer.count({
      where: { tenant_id: tenantId },
    });

    const res = await post(salesToken, `${id}/accept`).expect(409);
    expect(res.body.code).toBe('ONLINE_BOOKING_CUSTOMER_CANDIDATES');
    expect(res.body.candidates).toEqual([
      expect.objectContaining({ id: existing.id, blockLevel: 'NONE' }),
    ]);
    expect(await orderCount()).toBe(before);
    expect(
      await prisma.customer.count({ where: { tenant_id: tenantId } }),
    ).toBe(customersBefore);
    await expectStatus(id, 'HELD');

    await post(salesToken, `${id}/accept`, { customerId: existing.id }).expect(
      200,
    );
    expect(
      await prisma.customer.count({ where: { tenant_id: tenantId } }),
    ).toBe(customersBefore);
  });

  it('AUT-1880: WHEN a blocked customer shares the phone THEN the candidate is listed as blocked and no order is created', async () => {
    const phone = `+43 676 ${Math.floor(1000000 + Math.random() * 8999999)}`;
    const { id } = await heldRequest({ phone });
    const blocked = await prisma.customer.create({
      data: withPhoneDigits({
        tenant_id: tenantId,
        first_name: 'Gesperrt',
        last_name: 'Kunde',
        email: `blocked-${id}@example.com`,
        phone,
        block_level: 'ALL',
        block_reason: 'Open debt',
      }),
    });
    const before = await orderCount();

    const res = await post(salesToken, `${id}/accept`).expect(409);
    expect(res.body.code).toBe('ONLINE_BOOKING_CUSTOMER_CANDIDATES');
    expect(res.body.candidates).toEqual([
      expect.objectContaining({ id: blocked.id, blockLevel: 'ALL' }),
    ]);
    expect(await orderCount()).toBe(before);
    await expectStatus(id, 'HELD');
  });

  it('AUT-1880: WHEN name and plate match a customer without a phone match THEN accept answers 409 with that candidate and creates no customer', async () => {
    const { id } = await heldRequest({
      phone: '+43 664 0000000',
      customerName: 'Nora Namensgleich',
    });
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    const existing = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'nora',
        last_name: 'NAMENSGLEICH',
        email: `plate-${id}@example.com`,
      },
    });
    await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: existing.id,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        plate: stored.plate,
        plate_normalized: stored.plate_normalized,
      },
    });
    const customersBefore = await prisma.customer.count({
      where: { tenant_id: tenantId },
    });

    const res = await post(salesToken, `${id}/accept`).expect(409);
    expect(res.body.code).toBe('ONLINE_BOOKING_CUSTOMER_CANDIDATES');
    expect(res.body.candidates).toEqual([
      expect.objectContaining({ id: existing.id }),
    ]);
    expect(
      await prisma.customer.count({ where: { tenant_id: tenantId } }),
    ).toBe(customersBefore);
    await expectStatus(id, 'HELD');
  });

  it('WHEN the customer has a default bill-to THEN the accepted order carries it', async () => {
    const { id } = await heldRequest();
    const billTo = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Flotte', last_name: 'GmbH' },
    });
    await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Fahrer',
        last_name: 'Kunde',
        email: `hold-${id}@example.com`,
        default_bill_to_customer_id: billTo.id,
      },
    });

    const order = await acceptedOrder(id);
    expect(order.bill_to_customer_id).toBe(billTo.id);
  });

  /** Accepts the held request and reads the order it created. */
  const acceptedOrder = async (requestId: string, token = salesToken) => {
    const res = await post(token, `${requestId}/accept`).expect(200);
    return prisma.workshopOrder.findFirstOrThrow({
      where: {
        id: (res.body as { orderId: string }).orderId,
        tenant_id: tenantId,
      },
    });
  };
  /** The customer who sent the held request. */
  const makeRequester = (requestId: string) =>
    prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Erika',
        last_name: 'Beispiel',
        email: `hold-${requestId}@example.com`,
      },
    });
  const makeCarWithPlate = (plate: string, customerId: string) =>
    prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        plate,
        plate_normalized: plate,
        customer_id: customerId,
      },
    });

  it('AUT-4906: WHEN a service adviser accepts a request THEN the order starts without an adviser', async () => {
    const user = await basePrisma.user.findUniqueOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    // Without an employee for this user an empty advisor would prove nothing.
    await seedTestEmployee(prisma, {
      tenantId,
      name: 'Eva Berger',
      role: 'SERVICE_ADVISOR',
      userId: user.id,
    });
    const { id } = await heldRequest();

    const order = await acceptedOrder(id, adminToken);

    expect(order.service_advisor_id).toBeNull();
  });

  it('AUT-4623: WHEN the car of the request has a leasing company as payer THEN the accepted order bills it and the answer says so', async () => {
    const plate = 'WLEASE4623';
    const { id } = await heldRequest({ plateNormalized: plate });
    const leasing = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Leasing', last_name: 'Bank' },
    });
    const driver = await makeRequester(id);
    const car = await makeCarWithPlate(plate, driver.id);
    await prisma.vehicleParty.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: car.id,
        customer_id: leasing.id,
        role: 'LEASING',
      },
    });

    const res = await post(salesToken, `${id}/accept`).expect(200);

    expect(res.body).toMatchObject({ billToSource: 'VEHICLE' });
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: {
        id: (res.body as { orderId: string }).orderId,
        tenant_id: tenantId,
      },
    });
    expect(order.bill_to_customer_id).toBe(leasing.id);
  });

  async function plateScenario() {
    const { id } = await heldRequest();
    const plateNormalized = `W${id.slice(0, 6).toUpperCase()}`;
    const makeVehicle = (customerId: string | null) =>
      prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Golf VII',
          year: 2018,
          plate: 'W 123 AB',
          plate_normalized: plateNormalized,
        },
      });
    const makeCustomer = (email: string | null, lastName: string) =>
      prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Test',
          last_name: lastName,
          email,
        },
      });
    const plateCount = () =>
      prisma.vehicle.count({
        where: { tenant_id: tenantId, plate_normalized: plateNormalized },
      });
    return { id, makeVehicle, makeCustomer, plateCount };
  }

  const getMatch = (token: string, id: string) =>
    request(app.getHttpServer())
      .get(`/api/online-booking/requests/${id}/match`)
      .set(headers(token));

  it('AUT-3640: WHEN a request with an en-dash plate is accepted THEN the stored vehicle is used and none is created', async () => {
    const { id } = await heldRequest({
      plateNormalized: bookingPlateKey('B–12345'),
    });
    const requester = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Erika',
        last_name: 'Beispiel',
        email: `hold-${id}@example.com`,
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: requester.id,
        ...withPlateNormalized({ plate: 'B-12345' }),
        make: 'VW',
        model: 'Golf',
        year: 2018,
      },
    });
    const vehicles = () =>
      prisma.vehicle.count({ where: { tenant_id: tenantId } });
    const before = await vehicles();

    await post(salesToken, `${id}/accept`).expect(200);

    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
      select: { order: { select: { vehicle_id: true } } },
    });
    expect(stored.order?.vehicle_id).toBe(vehicle.id);
    expect(await vehicles()).toBe(before);
  });

  it('AUT-1881: WHEN the e-mail matches a customer and the vehicle is theirs THEN match previews both without writing', async () => {
    const { id, makeVehicle, makeCustomer, plateCount } = await plateScenario();
    const requester = await makeCustomer(`hold-${id}@example.com`, 'Beispiel');
    const vehicle = await makeVehicle(requester.id);
    const customersBefore = await prisma.customer.count({
      where: { tenant_id: tenantId },
    });

    const res = await getMatch(salesToken, id).expect(200);
    expect(res.body).toEqual({
      customerStatus: 'MATCHED',
      customer: expect.objectContaining({ id: requester.id }),
      candidates: [],
      vehicleStatus: 'KNOWN',
      vehicle: expect.objectContaining({
        id: vehicle.id,
        customerId: requester.id,
        label: 'VW Golf VII',
      }),
    });
    expect(
      await prisma.customer.count({ where: { tenant_id: tenantId } }),
    ).toBe(customersBefore);
    expect(await plateCount()).toBe(1);
    await expectStatus(id, 'HELD');
  });

  it('AUT-1881: WHEN only the phone matches THEN match lists the candidate and an explicit createCustomer creates a new customer', async () => {
    const phone = `+43 676 ${Math.floor(1000000 + Math.random() * 8999999)}`;
    const { id } = await heldRequest({ phone });
    const existing = await prisma.customer.create({
      data: withPhoneDigits({
        tenant_id: tenantId,
        first_name: 'Erika',
        last_name: 'Beispiel',
        email: `other-${id}@example.com`,
        phone,
      }),
    });

    const res = await getMatch(salesToken, id).expect(200);
    expect(res.body.customerStatus).toBe('CANDIDATES');
    expect(res.body.customer).toBeNull();
    expect(res.body.candidates).toEqual([
      expect.objectContaining({ id: existing.id, blockLevel: 'NONE' }),
    ]);
    expect(res.body.vehicleStatus).toBe('NEW');
    expect(res.body.vehicle).toBeNull();

    const accepted = await post(salesToken, `${id}/accept`, {
      createCustomer: true,
    }).expect(200);
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: {
        id: (accepted.body as { orderId: string }).orderId,
        tenant_id: tenantId,
      },
    });
    expect(order.customer_id).not.toBe(existing.id);
  });

  it('AUT-3779: WHEN another person books with a known e-mail THEN createCustomer creates a new customer with that e-mail instead of taking the match', async () => {
    const { id } = await heldRequest({ customerName: 'Erika Beispiel' });
    const email = `hold-${id}@example.com`;
    const existing = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Max',
        last_name: 'Beispiel',
        email,
      },
    });
    expect(
      (await getMatch(salesToken, id).expect(200)).body.customerStatus,
    ).toBe('MATCHED');

    const accepted = await post(salesToken, `${id}/accept`, {
      createCustomer: true,
    }).expect(200);
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: {
        id: (accepted.body as { orderId: string }).orderId,
        tenant_id: tenantId,
      },
      include: { customer: true },
    });
    expect(order.customer_id).not.toBe(existing.id);
    expect(order.customer).toMatchObject({
      tenant_id: tenantId,
      first_name: 'Erika',
      last_name: 'Beispiel',
      email,
    });
  });

  it('AUT-3687: WHEN a company with a contact person matches THEN match names the company', async () => {
    const phone = `+43 676 ${Math.floor(1000000 + Math.random() * 8999999)}`;
    const { id } = await heldRequest({ phone });
    const company = await prisma.customer.create({
      data: withPhoneDigits({
        tenant_id: tenantId,
        type: 'COMPANY',
        company_name: 'Leitner Bau GmbH',
        first_name: 'Karin',
        last_name: 'Leitner',
        phone,
      }),
    });

    const res = await getMatch(salesToken, id).expect(200);
    expect(res.body.candidates).toEqual([
      expect.objectContaining({
        id: company.id,
        firstName: 'Karin',
        lastName: 'Leitner',
        companyName: 'Leitner Bau GmbH',
      }),
    ]);
  });

  it('AUT-1881: WHEN nothing matches THEN match says NEW for customer and vehicle', async () => {
    const { id } = await heldRequest();
    const res = await getMatch(salesToken, id).expect(200);
    expect(res.body).toEqual({
      customerStatus: 'NEW',
      customer: null,
      candidates: [],
      vehicleStatus: 'NEW',
      vehicle: null,
    });
  });

  it('AUT-1881: WHEN the plate belongs to another customer than the matched one THEN match flags OTHER_OWNER', async () => {
    const { id, makeVehicle, makeCustomer } = await plateScenario();
    await makeCustomer(`hold-${id}@example.com`, 'Beispiel');
    const owner = await makeCustomer(null, 'Mustermann');
    const vehicle = await makeVehicle(owner.id);

    const res = await getMatch(salesToken, id).expect(200);
    expect(res.body.customerStatus).toBe('MATCHED');
    expect(res.body.vehicleStatus).toBe('OTHER_OWNER');
    expect(res.body.vehicle).toEqual(
      expect.objectContaining({ id: vehicle.id, customerId: owner.id }),
    );
  });

  it('AUT-1881: WHEN no e-mail matches and the plate belongs to another customer THEN match and list flag OTHER_OWNER, never KNOWN', async () => {
    const { id, makeVehicle, makeCustomer } = await plateScenario();
    const owner = await makeCustomer(null, 'Mustermann');
    const vehicle = await makeVehicle(owner.id);

    const res = await getMatch(salesToken, id).expect(200);
    expect(res.body.customerStatus).toBe('CANDIDATES');
    expect(res.body.customer).toBeNull();
    expect(res.body.candidates).toEqual([
      expect.objectContaining({ id: owner.id }),
    ]);
    expect(res.body.vehicleStatus).toBe('OTHER_OWNER');
    expect(res.body.vehicle).toEqual(
      expect.objectContaining({ id: vehicle.id, customerId: owner.id }),
    );
    const list = await request(app.getHttpServer())
      .get('/api/online-booking/requests')
      .set(headers(salesToken))
      .expect(200);
    const item = (
      list.body.items as Array<{
        id: string;
        customerStatus: string;
        vehicleStatus: string;
      }>
    ).find((entry) => entry.id === id);
    expect(item).toEqual(
      expect.objectContaining({
        customerStatus: 'CANDIDATES',
        plateHolderName: expect.stringContaining('Mustermann'),
        vehicleStatus: 'OTHER_OWNER',
      }),
    );
  });

  it('AUT-1881: WHEN the requester has an own vehicle next to an older foreign one THEN match offers the own vehicle like accept does', async () => {
    const { id, makeVehicle, makeCustomer } = await plateScenario();
    const requester = await makeCustomer(`hold-${id}@example.com`, 'Beispiel');
    const other = await makeCustomer(null, 'Mustermann');
    await makeVehicle(other.id);
    const own = await makeVehicle(requester.id);

    const res = await getMatch(salesToken, id).expect(200);
    expect(res.body.vehicleStatus).toBe('KNOWN');
    expect(res.body.vehicle.id).toBe(own.id);
  });

  it('AUT-1881: WHEN the list is requested THEN each item carries the same statuses as its match preview', async () => {
    const phone = `+43 676 ${Math.floor(1000000 + Math.random() * 8999999)}`;
    const candidate = await heldRequest({ phone });
    const fresh = await heldRequest();
    await prisma.customer.create({
      data: withPhoneDigits({
        tenant_id: tenantId,
        first_name: 'Erika',
        last_name: 'Beispiel',
        email: `other-${candidate.id}@example.com`,
        phone,
      }),
    });
    const list = await request(app.getHttpServer())
      .get('/api/online-booking/requests')
      .set(headers(salesToken))
      .expect(200);
    const items = list.body.items as Array<{
      id: string;
      customerStatus: string;
      vehicleStatus: string;
    }>;
    for (const { id } of [candidate, fresh]) {
      const match = await getMatch(salesToken, id).expect(200);
      expect(items.find((entry) => entry.id === id)).toEqual(
        expect.objectContaining({
          customerStatus: match.body.customerStatus,
          vehicleStatus: match.body.vehicleStatus,
        }),
      );
    }
    expect(
      items.find((entry) => entry.id === candidate.id)?.customerStatus,
    ).toBe('CANDIDATES');
  });

  it('AUT-1881: WHEN the request is decided, unknown or the caller is a mechanic THEN match answers 404 or 403', async () => {
    const { id } = await heldRequest();
    await getMatch(techToken, id).expect(403);
    await getMatch(salesToken, randomUUID()).expect(404);
    await post(salesToken, `${id}/reject`, {
      reason: 'CONTACT_US',
    }).expect(200);
    await getMatch(salesToken, id).expect(404);
  });

  it('AUT-1879: WHEN the plate belongs to another customer THEN accept returns 409 with a code, creates no second vehicle and no order', async () => {
    const { id, makeVehicle, makeCustomer, plateCount } = await plateScenario();
    const owner = await makeCustomer(null, 'Mustermann');
    const ownerVehicle = await makeVehicle(owner.id);
    const before = await orderCount();

    // AUT-3780: the holder is a candidate, so the customer is decided first.
    const res = await post(salesToken, `${id}/accept`)
      .send({ createCustomer: true })
      .expect(409);
    expect(res.body.code).toBe('ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH');
    // AUT-2330: the conflict names the vehicle and its owner for the dialog.
    expect(res.body.vehicle).toEqual({
      id: ownerVehicle.id,
      plate: 'W 123 AB',
      label: 'VW Golf VII',
      ownerName: 'Test Mustermann',
    });
    expect(await plateCount()).toBe(1);
    expect(await orderCount()).toBe(before);
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored.status).toBe('HELD');
  });

  it('AUT-3780: WHEN only the plate is known THEN accept answers 409 with its holder and assigns nobody', async () => {
    const { id, makeVehicle, makeCustomer } = await plateScenario();
    const owner = await makeCustomer(null, 'Mustermann');
    await makeVehicle(owner.id);
    const before = await orderCount();

    const res = await post(salesToken, `${id}/accept`).expect(409);
    expect(res.body.code).toBe('ONLINE_BOOKING_CUSTOMER_CANDIDATES');
    expect(res.body.candidates).toEqual([
      expect.objectContaining({ id: owner.id }),
    ]);
    expect(await orderCount()).toBe(before);
    await expectStatus(id, 'HELD');
  });

  it('AUT-3780: WHEN a company books under its name with a new e-mail THEN match offers it by name, only inside the tenant', async () => {
    const { id } = await heldRequest({ customerName: 'Elektro Namens GmbH' });
    const data = {
      first_name: '',
      last_name: '',
      type: 'COMPANY' as const,
      company_name: 'Elektro Namens GmbH',
    };
    const company = await prisma.customer.create({
      data: { ...data, tenant_id: tenantId },
    });
    await createTenantAwarePrisma(basePrisma, foreignTenantId!).customer.create(
      { data: { ...data, tenant_id: foreignTenantId! } },
    );

    const res = await getMatch(salesToken, id).expect(200);
    expect(res.body.customerStatus).toBe('CANDIDATES');
    expect(res.body.candidates).toEqual([
      expect.objectContaining({ id: company.id }),
    ]);
  });

  it('AUT-2330: WHEN the plate belongs to a company THEN the 409 names the company', async () => {
    const { id, makeVehicle } = await plateScenario();
    const company = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: '',
        last_name: '',
        type: 'COMPANY',
        company_name: 'Flotte Beispiel GmbH',
      },
    });
    await makeVehicle(company.id);

    // AUT-3780: the holder is a candidate, so the customer is decided first.
    const res = await post(salesToken, `${id}/accept`)
      .send({ createCustomer: true })
      .expect(409);
    expect(res.body.vehicle).toEqual(
      expect.objectContaining({ ownerName: 'Flotte Beispiel GmbH' }),
    );
  });

  it('AUT-1879: WHEN staff pick the other customer’s vehicle explicitly THEN the order uses it and no duplicate is created', async () => {
    const { id, makeVehicle, makeCustomer, plateCount } = await plateScenario();
    const owner = await makeCustomer(null, 'Mustermann');
    const vehicle = await makeVehicle(owner.id);

    const accepted = await post(salesToken, `${id}/accept`)
      .send({ createCustomer: true, vehicleId: vehicle.id })
      .expect(200);
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: {
        id: (accepted.body as { orderId: string }).orderId,
        tenant_id: tenantId,
      },
    });
    expect(order.vehicle_id).toBe(vehicle.id);
    expect(await plateCount()).toBe(1);
  });

  it.each(['same customer', 'no owner', 'legacy duplicate'] as const)(
    'AUT-1879: WHEN the plate already exists (%s) THEN accept reuses the matching vehicle and creates no new row',
    async (variant) => {
      const { id, makeVehicle, makeCustomer, plateCount } =
        await plateScenario();
      const requester = await makeCustomer(
        `hold-${id}@example.com`,
        'Beispiel',
      );
      let expectedId: string;
      let rows = 1;
      if (variant === 'same customer') {
        expectedId = (await makeVehicle(requester.id)).id;
      } else if (variant === 'no owner') {
        expectedId = (await makeVehicle(null)).id;
      } else {
        const other = await makeCustomer(null, 'Mustermann');
        await makeVehicle(other.id);
        expectedId = (await makeVehicle(requester.id)).id;
        rows = 2;
      }

      const res = await post(salesToken, `${id}/accept`).expect(200);
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: {
          id: (res.body as { orderId: string }).orderId,
          tenant_id: tenantId,
        },
      });
      expect(order.vehicle_id).toBe(expectedId);
      expect(await plateCount()).toBe(rows);
    },
  );

  it('Scenario 4: WHEN the expiry cron runs twice at once THEN each expired hold is released once', async () => {
    const expired = await Promise.all([
      heldRequest({ holdExpiresInMs: -60_000 }),
      heldRequest({ holdExpiresInMs: -120_000 }),
      heldRequest({ holdExpiresInMs: -180_000 }),
    ]);
    const open = await heldRequest({ holdExpiresInMs: 6 * HOUR_MS });
    const ids = expired.map((row) => row.id);
    // Holds left expired by earlier scenarios are released by the same run.
    const dueBefore = await prisma.workshopBookingRequest.count({
      where: {
        tenant_id: tenantId,
        status: 'HELD',
        hold_expires_at: { lte: new Date() },
      },
    });
    const notifiedBefore = notifier.rejected.length;
    const cron = app.get(OnlineBookingRequestExpiryService);
    const now = new Date();

    const results = await runWithTenantContext(
      tenantId,
      () =>
        Promise.all([
          cron.expireForTenant(tenantId, now),
          cron.expireForTenant(tenantId, now),
        ]),
      { userId: tenant.firebaseUid, activeSiteId: siteId },
    );
    expect(results.reduce((sum, r) => sum + r.holdsExpired, 0)).toBe(dueBefore);

    const rows = await prisma.workshopBookingRequest.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
    });
    expect(rows.map((r) => r.status)).toEqual(ids.map(() => 'EXPIRED'));
    expect(rows.every((r) => r.reason === 'EXPIRED')).toBe(true);
    const notified = notifier.rejected
      .slice(notifiedBefore)
      .filter((n) => ids.includes(n.requestId));
    expect(notified).toHaveLength(ids.length);
    expect(new Set(notified.map((n) => n.requestId)).size).toBe(ids.length);
    expect(notified.every((n) => n.reason === 'EXPIRED')).toBe(true);
    const stillOpen = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id: open.id, tenant_id: tenantId },
    });
    expect(stillOpen.status).toBe('HELD');

    // The locked entry point: a second concurrent run is skipped or finds nothing left to release.
    const runs = await Promise.all([cron.run(), cron.run()]);
    expect(runs).toContain(true);
    expect(
      notifier.rejected
        .slice(notifiedBefore)
        .filter((n) => ids.includes(n.requestId)),
    ).toHaveLength(ids.length);
  });

  it('Anti-criterion: WHEN the cron runs on an accepted request THEN request and order are untouched', async () => {
    const { id } = await heldRequest();
    const accepted = await post(salesToken, `${id}/accept`).expect(200);
    const orderId = (accepted.body as { orderId: string }).orderId;
    // The hold timestamp lies in the past, as it does for every accepted request once its TTL has passed.
    await prisma.workshopBookingRequest.updateMany({
      where: { id, tenant_id: tenantId },
      data: { hold_expires_at: new Date(Date.now() - HOUR_MS) },
    });
    const orders = await orderCount();
    const notifiedBefore = notifier.rejected.length;

    const result = await runWithTenantContext(
      tenantId,
      () =>
        app
          .get(OnlineBookingRequestExpiryService)
          .expireForTenant(tenantId, new Date()),
      { userId: tenant.firebaseUid, activeSiteId: siteId },
    );
    expect(result.holdsExpired).toBe(0);
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored.status).toBe('ACCEPTED');
    expect(await orderCount()).toBe(orders);
    expect(
      await prisma.workshopOrder.count({
        where: { id: orderId, tenant_id: tenantId },
      }),
    ).toBe(1);
    expect(notifier.rejected).toHaveLength(notifiedBefore);
  });

  it('Scenario 5: WHEN a mechanic calls list, accept or reject THEN 403 and nothing changes', async () => {
    const { id } = await heldRequest();
    const before = await orderCount();
    await request(app.getHttpServer())
      .get('/api/online-booking/requests')
      .set(headers(techToken))
      .expect(403);
    await post(techToken, `${id}/accept`).expect(403);
    await post(techToken, `${id}/reject`, { reason: 'OTHER' }).expect(403);
    expect(await orderCount()).toBe(before);
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored.status).toBe('HELD');
  });

  it('AUT-1885: WHEN requests are open THEN the summary counts only open holds of the active site with the soonest expiry', async () => {
    await heldRequest({ holdExpiresInMs: 2 * HOUR_MS });
    await heldRequest({ holdExpiresInMs: 9 * HOUR_MS });
    await heldRequest({ holdExpiresInMs: -HOUR_MS });
    await heldRequest({ status: 'ACCEPTED' });
    const open = await prisma.workshopBookingRequest.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        status: 'HELD',
        hold_expires_at: { gt: new Date() },
      },
      orderBy: { hold_expires_at: 'asc' },
    });

    const res = await request(app.getHttpServer())
      .get('/api/online-booking/requests/summary')
      .set(headers(salesToken))
      .expect(200);
    expect(res.body).toEqual({
      count: open.length,
      nextExpiresAt: open[0].hold_expires_at?.toISOString(),
    });
    const list = await request(app.getHttpServer())
      .get('/api/online-booking/requests')
      .set(headers(salesToken))
      .expect(200);
    expect((list.body as { items: unknown[] }).items).toHaveLength(open.length);
  });

  it('AUT-1885: WHEN a mechanic or a disabled tenant asks for the summary THEN 403', async () => {
    await request(app.getHttpServer())
      .get('/api/online-booking/requests/summary')
      .set(headers(techToken))
      .expect(403);
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: false },
    });
    try {
      const res = await request(app.getHttpServer())
        .get('/api/online-booking/requests/summary')
        .set(headers(salesToken))
        .expect(403);
      expect(res.body.code).toBe('ONLINE_BOOKING_DISABLED');
    } finally {
      await prisma.tenant.update({
        where: { id: tenantId },
        data: { online_booking_enabled: true },
      });
    }
  });

  it('AUT-1885: WHEN a request is accepted or rejected THEN a site-scoped realtime event follows, and none on a failed decision', async () => {
    const emit = jest.spyOn(
      app.get(DashboardRealtimeService),
      'emitEntityUpdated',
    );
    try {
      const accepted = await heldRequest();
      const rejected = await heldRequest();
      emit.mockClear();
      await post(salesToken, `${accepted.id}/accept`).expect(200);
      await post(salesToken, `${rejected.id}/reject`, {
        reason: 'CONTACT_US',
      }).expect(200);
      await post(salesToken, `${rejected.id}/reject`, {
        reason: 'CONTACT_US',
      }).expect(409);
      const events = emit.mock.calls.filter(
        ([, input]) =>
          input.type === 'WORKSHOP_BOOKING_REQUEST' && input.siteId === siteId,
      );
      expect(events.map(([tid, input]) => [tid, input])).toEqual([
        [
          tenantId,
          {
            type: 'WORKSHOP_BOOKING_REQUEST',
            action: 'UPDATED',
            entityId: accepted.id,
            siteId,
            status: 'ACCEPTED',
          },
        ],
        [
          tenantId,
          {
            type: 'WORKSHOP_BOOKING_REQUEST',
            action: 'UPDATED',
            entityId: rejected.id,
            siteId,
            status: 'REJECTED',
          },
        ],
      ]);
    } finally {
      emit.mockRestore();
    }
  });

  it('Feature flag: WHEN online_booking is off THEN list, accept and reject are denied', async () => {
    const { id } = await heldRequest();
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: false },
    });
    try {
      const list = await request(app.getHttpServer())
        .get('/api/online-booking/requests')
        .set(headers(salesToken))
        .expect(403);
      expect(list.body.code).toBe('ONLINE_BOOKING_DISABLED');
      await post(salesToken, `${id}/accept`).expect(403);
      await post(salesToken, `${id}/reject`, { reason: 'OTHER' }).expect(403);
    } finally {
      await prisma.tenant.update({
        where: { id: tenantId },
        data: { online_booking_enabled: true },
      });
    }
    const stored = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(stored.status).toBe('HELD');
  });

  /** A customer's vehicle with a live order, for the attach scenarios (AUT-1890). */
  async function liveOrderFor(
    plateNormalized: string,
    status: WorkshopOrderStatus = 'SCHEDULED',
    withStart = true,
    startAt?: Date,
  ) {
    const customer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Max', last_name: 'Mustermann' },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        plate: plateNormalized,
        plate_normalized: plateNormalized,
      },
    });
    const start = startAt ?? nextWindow().start;
    return prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-AUT1890-${randomUUID().slice(0, 8)}`,
        status,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        bay_id: bayId,
        odometer: 0,
        fuel_level: 0,
        notes: 'Existing note',
        scheduled_start_at: withStart ? start : null,
        scheduled_end_at: withStart
          ? new Date(start.getTime() + HOUR_MS)
          : null,
      },
    });
  }

  /** The `openOrder` of each request as the staff list shows it. */
  async function listedOpenOrders(): Promise<Map<string, unknown>> {
    const list = await request(app.getHttpServer())
      .get('/api/online-booking/requests')
      .set(headers(salesToken))
      .expect(200);
    const { items } = list.body as {
      items: Array<{ id: string; openOrder: unknown }>;
    };
    return new Map(items.map((item) => [item.id, item.openOrder]));
  }

  it('AUT-1890: WHEN the plate has a live order THEN the list names it, and accept without attach still answers 409 VEHICLE_HAS_ACTIVE_ORDER', async () => {
    const plate = `A${randomUUID().slice(0, 6).toUpperCase()}`;
    const { id, window } = await heldRequest({ plateNormalized: plate });
    // AUT-3776: only an order on the requested day blocks a second one.
    const order = await liveOrderFor(plate, 'SCHEDULED', true, window.start);
    const free = await heldRequest();

    const openOrders = await listedOpenOrders();
    expect(openOrders.get(id)).toEqual({
      id: order.id,
      orderNumber: order.order_number,
      scheduledStartAt: order.scheduled_start_at?.toISOString(),
      separateAllowed: false,
      customerName: 'Max Mustermann',
      requesterMatches: false,
    });
    expect(openOrders.get(free.id)).toBeNull();

    const res = await post(salesToken, `${id}/accept`, {
      customerId: order.customer_id,
      vehicleId: order.vehicle_id,
    }).expect(409);
    expect(res.body).toMatchObject({
      code: 'VEHICLE_HAS_ACTIVE_ORDER',
      orderId: order.id,
    });
    await expectStatus(id, 'HELD');
  });

  it('AUT-3776: WHEN the car is in the shop today and the request is for another day THEN the card names the order and accept books a second appointment', async () => {
    const plate = `G${randomUUID().slice(0, 6).toUpperCase()}`;
    const order = await liveOrderFor(plate, 'INTAKE', false);
    const { id, window } = await heldRequest({ plateNormalized: plate });

    const openOrders = await listedOpenOrders();
    expect(openOrders.get(id)).toEqual({
      id: order.id,
      orderNumber: order.order_number,
      scheduledStartAt: null,
      separateAllowed: true,
      customerName: 'Max Mustermann',
      requesterMatches: false,
    });

    const res = await post(salesToken, `${id}/accept`, {
      customerId: order.customer_id,
      vehicleId: order.vehicle_id,
    }).expect(200);
    const orders = await prisma.workshopOrder.findMany({
      where: { tenant_id: tenantId, vehicle_id: order.vehicle_id },
      select: { id: true, status: true, scheduled_start_at: true },
    });
    expect(orders).toHaveLength(2);
    expect(orders.find((row) => row.id === order.id)?.status).toBe('INTAKE');
    const second = orders.find(
      (row) => row.id === (res.body as { orderId: string }).orderId,
    );
    expect(second?.status).toBe('SCHEDULED');
    expect(second?.scheduled_start_at?.toISOString()).toBe(
      window.start.toISOString(),
    );
    await expectStatus(id, 'ACCEPTED');
  });

  it('AUT-1890: WHEN an advisor attaches the request to the live order THEN it is ACCEPTED, no second order exists, the wish is in the notes, the hold is released and the mail names the order appointment', async () => {
    const plate = `B${randomUUID().slice(0, 6).toUpperCase()}`;
    const order = await liveOrderFor(plate);
    const { id, window } = await heldRequest({
      plateNormalized: plate,
      customerName: 'Erika Beispiel',
    });
    // Other tests add bays to this tenant, so the hold is checked on its own bay, not on the whole grid.
    expect(await holdsOnBay(window)).toBe(1);
    const before = await orderCount();
    const mailsBefore = notifier.accepted.length;

    const res = await post(salesToken, `${id}/accept`, {
      attachToOrderId: order.id,
      confirmOtherRequester: true,
    }).expect(200);
    expect(res.body).toMatchObject({
      requestId: id,
      status: 'ACCEPTED',
      orderId: order.id,
      orderNumber: order.order_number,
    });
    expect(await orderCount()).toBe(before);
    await expectStatus(id, 'ACCEPTED');
    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: order.id, tenant_id: tenantId },
    });
    const asked = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    // AUT-3778: the name and number differ from the order's customer, so the note carries them.
    expect(stored.notes).toBe(
      `Existing note\nOnline-Buchungsanfrage: Hour: Brake noise · Angefragt von Erika Beispiel · ${asked.phone}`,
    );
    expect(stored.callback_phone).toBe(asked.phone);
    expect(await holdsOnBay(window)).toBe(0);
    // AUT-2713: the order keeps its appointment, the order id is stored on the request, and the unique order link stays empty.
    expect(stored.scheduled_start_at?.toISOString()).toBe(
      order.scheduled_start_at?.toISOString(),
    );
    expect(stored.scheduled_start_at?.toISOString()).not.toBe(
      window.start.toISOString(),
    );
    const storedRequest = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id, tenant_id: tenantId },
    });
    expect(storedRequest.attached_order_id).toBe(order.id);
    expect(stored.online_booking_request_id).toBeNull();
    const history = await request(app.getHttpServer())
      .get(`/api/online-booking/requests/history?q=${plate}`)
      .set(headers(salesToken))
      .expect(200);
    const rows = (history.body as { items: Array<{ id: string }> }).items;
    expect(rows.find((item) => item.id === id)).toMatchObject({
      orderId: order.id,
      orderNumber: order.order_number,
      attached: true,
    });
    expect(notifier.accepted.length).toBe(mailsBefore + 1);
    const outbox = await prisma.notificationOutbox.findFirstOrThrow({
      where: { tenant_id: tenantId, source_entity_id: id },
    });
    // AUT-3777: the order's appointment and the type, and the requested slot only as dropped.
    const when = (date: Date | null) =>
      new Intl.DateTimeFormat('de-AT', {
        timeZone: 'Europe/Vienna',
        dateStyle: 'full',
        timeStyle: 'short',
      }).format(date ?? undefined);
    expect(order.scheduled_start_at?.toISOString()).not.toBe(
      window.start.toISOString(),
    );
    expect(outbox.body).toContain(
      `Wir erledigen Hour bei Ihrem Termin am ${when(order.scheduled_start_at)} mit. Ihr Wunschtermin am ${when(window.start)} entfällt.`,
    );
    expect(outbox.subject).not.toContain('Terminbestätigung');
  });

  it('AUT-3777: WHEN attach also carries another slot THEN the mail still names the slot the customer asked for as dropped', async () => {
    const plate = `G${randomUUID().slice(0, 6).toUpperCase()}`;
    const order = await liveOrderFor(plate);
    const { id, window } = await heldRequest({ plateNormalized: plate });
    const other = nextWindow();

    await post(salesToken, `${id}/accept`, {
      attachToOrderId: order.id,
      confirmOtherRequester: true,
      scheduledStartAt: other.start.toISOString(),
      scheduledEndAt: other.end.toISOString(),
    }).expect(200);
    const outbox = await prisma.notificationOutbox.findFirstOrThrow({
      where: { tenant_id: tenantId, source_entity_id: id },
    });
    const when = new Intl.DateTimeFormat('de-AT', {
      timeZone: 'Europe/Vienna',
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(window.start);
    expect(outbox.body).toContain(`Ihr Wunschtermin am ${when} entfällt.`);
    // AUT-3791: "Erledigt" names only the wish, never the other slot the customer did not ask for.
    const history = await request(app.getHttpServer())
      .get(`/api/online-booking/requests/history?q=${plate}`)
      .set(headers(salesToken))
      .expect(200);
    expect(
      (history.body as { items: Array<{ id: string }> }).items,
    ).toContainEqual(
      expect.objectContaining({
        id,
        attached: true,
        slotStartAt: window.start.toISOString(),
        requestedStartAt: null,
      }),
    );
  });

  it('AUT-1890/AUT-3777: WHEN the live order has no appointment (INTAKE) THEN the mail says the time is still to be agreed and drops the wish', async () => {
    const plate = `F${randomUUID().slice(0, 6).toUpperCase()}`;
    const order = await liveOrderFor(plate, 'INTAKE', false);
    const { id, window } = await heldRequest({ plateNormalized: plate });

    await post(salesToken, `${id}/accept`, {
      attachToOrderId: order.id,
      confirmOtherRequester: true,
    }).expect(200);
    await expectStatus(id, 'ACCEPTED');
    const outbox = await prisma.notificationOutbox.findFirstOrThrow({
      where: { tenant_id: tenantId, source_entity_id: id },
    });
    expect(outbox.body).toContain('Den Termin stimmen wir mit Ihnen ab.');
    const wish = new Intl.DateTimeFormat('de-AT', {
      timeZone: 'Europe/Vienna',
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(window.start);
    expect(outbox.body).toContain(`Ihr Wunschtermin am ${wish} entfällt.`);
    expect(outbox.subject).not.toMatch(/\d{2}:\d{2}/);
  });

  it('AUT-3816: WHEN the requester is not the order customer THEN attach without confirmation answers 409 with a code and nothing changes', async () => {
    const plate = `H${randomUUID().slice(0, 6).toUpperCase()}`;
    const order = await liveOrderFor(plate);
    const { id } = await heldRequest({ plateNormalized: plate });
    const mailsBefore = notifier.accepted.length;

    const res = await post(salesToken, `${id}/accept`, {
      attachToOrderId: order.id,
    }).expect(409);
    expect(res.body).toMatchObject({
      code: 'ONLINE_BOOKING_ATTACH_REQUESTER_MISMATCH',
    });
    await expectStatus(id, 'HELD');
    const untouched = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: order.id, tenant_id: tenantId },
    });
    expect(untouched.notes).toBe('Existing note');
    expect(notifier.accepted.length).toBe(mailsBefore);
  });

  it('AUT-3816: WHEN the requester is the order customer THEN the list says so and attach needs no confirmation', async () => {
    const plate = `I${randomUUID().slice(0, 6).toUpperCase()}`;
    const order = await liveOrderFor(plate);
    // Unique: a same name would make other requests of this suite candidates (AUT-3780).
    const lastName = `Beispiel${randomUUID().slice(0, 8)}`;
    await prisma.customer.updateMany({
      where: { id: order.customer_id ?? '', tenant_id: tenantId },
      data: { first_name: 'Nora', last_name: lastName },
    });
    const { id } = await heldRequest({
      plateNormalized: plate,
      customerName: `Nora ${lastName}`,
    });

    expect((await listedOpenOrders()).get(id)).toMatchObject({
      customerName: `Nora ${lastName}`,
      requesterMatches: true,
    });
    await post(salesToken, `${id}/accept`, {
      attachToOrderId: order.id,
    }).expect(200);
  });

  it('AUT-1890: WHEN the target order belongs to another plate, is not live or does not exist THEN attach answers 404 and the request stays HELD', async () => {
    const plate = `C${randomUUID().slice(0, 6).toUpperCase()}`;
    const other = await liveOrderFor(
      `D${randomUUID().slice(0, 6).toUpperCase()}`,
    );
    const done = await liveOrderFor(plate, 'COMPLETED');
    const { id } = await heldRequest({ plateNormalized: plate });

    for (const attachToOrderId of [other.id, done.id, randomUUID()]) {
      await post(salesToken, `${id}/accept`, { attachToOrderId }).expect(404);
    }
    await expectStatus(id, 'HELD');
    const untouched = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: other.id, tenant_id: tenantId },
    });
    expect(untouched.notes).toBe('Existing note');
  });

  it('AUT-1890 role matrix: WHEN a mechanic attaches THEN 403 and the request stays HELD', async () => {
    const plate = `E${randomUUID().slice(0, 6).toUpperCase()}`;
    const order = await liveOrderFor(plate);
    const { id } = await heldRequest({ plateNormalized: plate });
    await post(techToken, `${id}/accept`, { attachToOrderId: order.id }).expect(
      403,
    );
    await expectStatus(id, 'HELD');
  });

  /** AUT-3778: a returning customer with an old number who books with a new one. */
  async function returningCustomer(firstName = 'Erika') {
    const { id } = await heldRequest({
      phone: '+43 699 11122233',
      customerName: 'Erika Beispiel',
    });
    const customer = await prisma.customer.create({
      data: withPhoneDigits({
        tenant_id: tenantId,
        first_name: firstName,
        last_name: 'Beispiel',
        email: `hold-${id}@example.com`,
        phone: '0664 7654321',
      }),
    });
    const stored = () =>
      prisma.customer.findFirstOrThrow({
        where: { id: customer.id, tenant_id: tenantId },
      });
    return { id, customer, stored };
  }

  const orderDetail = async (orderId: string) =>
    (
      await request(app.getHttpServer())
        .get(`/api/workshop/orders/${orderId}`)
        .set(headers(salesToken))
        .expect(200)
    ).body as {
      callback_phone: string | null;
      onlineBookingRequest: { requester: object | null };
    };

  it('AUT-3778: WHEN a known customer books with a new number THEN the order carries it as callback number and shows the requester, and the customer record stays', async () => {
    const { id, stored } = await returningCustomer('Petra');

    const res = await post(salesToken, `${id}/accept`).expect(200);

    const detail = await orderDetail((res.body as { orderId: string }).orderId);
    expect(detail.callback_phone).toBe('+43 699 11122233');
    expect(detail.onlineBookingRequest.requester).toEqual({
      name: 'Erika Beispiel',
      phone: '+43 699 11122233',
    });
    expect((await stored()).phone).toBe('0664 7654321');
  });

  it('AUT-3778: WHEN the advisor ticks save number THEN the customer phone and its search digits change with an audit entry', async () => {
    const { id, customer, stored } = await returningCustomer();

    await post(salesToken, `${id}/accept`, {
      savePhoneToCustomer: true,
    }).expect(200);

    expect(await stored()).toMatchObject({
      phone: '+43 699 11122233',
      phone_digits: '069911122233',
    });
    const audit = await prisma.auditLog.findFirst({
      where: {
        tenant_id: tenantId,
        entity_type: 'Customer',
        entity_id: customer.id,
      },
    });
    // The audit log masks the number itself.
    expect(audit).toMatchObject({ action: 'UPDATE' });
  });

  it('AUT-3778 role matrix: WHEN a mechanic sends save number THEN 403 and the customer phone stays', async () => {
    const { id, stored } = await returningCustomer();

    await post(techToken, `${id}/accept`, { savePhoneToCustomer: true }).expect(
      403,
    );

    expect((await stored()).phone).toBe('0664 7654321');
    await expectStatus(id, 'HELD');
  });

  it('AUT-3778: WHEN attaching to an order with a callback number THEN it is kept and the new number is in the note', async () => {
    const plate = `G${randomUUID().slice(0, 6).toUpperCase()}`;
    const order = await liveOrderFor(plate);
    await prisma.workshopOrder.updateMany({
      where: { id: order.id, tenant_id: tenantId },
      data: { callback_phone: '0660 1112223' },
    });
    const { id } = await heldRequest({
      plateNormalized: plate,
      phone: '+43 699 11122233',
    });

    await post(salesToken, `${id}/accept`, {
      attachToOrderId: order.id,
      confirmOtherRequester: true,
    }).expect(200);

    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: order.id, tenant_id: tenantId },
    });
    expect(stored.callback_phone).toBe('0660 1112223');
    expect(stored.notes).toContain('+43 699 11122233');
  });

  it('Anti-criterion: the decision and expiry services call no mail provider directly', () => {
    for (const file of [
      '../src/online-booking/online-booking-decision.service.ts',
      '../src/online-booking/online-booking-request-expiry.service.ts',
    ]) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).not.toMatch(
        /nodemailer|smtp|sendgrid|postmark|resend|sendMail/i,
      );
    }
  });

  it('AUT-1891: WHEN requests were rejected, expired or accepted THEN the history lists them with status, reason, date and order, filtered by search and cursor', async () => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const decidedAt = new Date();
    const rejected = await heldRequest();
    const lapsed = await heldRequest({ holdExpiresInMs: -HOUR_MS });
    const expired = await heldRequest();
    const open = await heldRequest();
    const accepted = await heldRequest();
    await prisma.workshopBookingRequest.updateMany({
      where: { id: { in: [rejected.id, lapsed.id, expired.id, accepted.id] } },
      data: { customer_name: `Huber ${tag}`, plate_normalized: `Z${tag}` },
    });
    await post(salesToken, `${rejected.id}/reject`, {
      reason: 'NO_CAPACITY',
    }).expect(200);
    await prisma.workshopBookingRequest.update({
      where: { id: expired.id },
      data: {
        status: 'EXPIRED',
        reason: 'EXPIRED',
        decided_at: decidedAt,
      },
    });
    const acceptedResponse = await post(
      salesToken,
      `${accepted.id}/accept`,
    ).expect(200);
    const orderId = (acceptedResponse.body as { orderId: string }).orderId;
    const history = (query: string, token = salesToken) =>
      request(app.getHttpServer())
        .get(`/api/online-booking/requests/history${query}`)
        .set(headers(token));
    type Row = {
      id: string;
      status: string;
      reason: string | null;
      decidedAt: string;
      orderId: string | null;
      orderNumber: string | null;
    };

    const all = await history(`?q=${tag}`).expect(200);
    const body = all.body as {
      items: Row[];
      nextCursor: string | null;
      expiredThisWeek: number;
    };
    const byId = new Map(body.items.map((row) => [row.id, row]));
    expect([...byId.keys()].sort()).toEqual(
      [rejected.id, lapsed.id, expired.id, accepted.id].sort(),
    );
    expect(byId.has(open.id)).toBe(false);
    expect(byId.get(rejected.id)).toMatchObject({
      status: 'REJECTED',
      reason: 'NO_CAPACITY',
      orderId: null,
    });
    expect(byId.get(lapsed.id)).toMatchObject({
      status: 'EXPIRED',
      reason: 'EXPIRED',
    });
    expect(byId.get(expired.id)?.decidedAt).toBe(decidedAt.toISOString());
    expect(byId.get(accepted.id)).toMatchObject({
      status: 'ACCEPTED',
      orderId,
    });
    expect(byId.get(accepted.id)?.orderNumber).toEqual(expect.any(String));
    expect(body.expiredThisWeek).toBeGreaterThanOrEqual(2);

    const byPlate = await history(`?q=z${tag.toLowerCase()}`).expect(200);
    expect((byPlate.body as { items: Row[] }).items).toHaveLength(4);
    const byMail = await history(
      `?q=${encodeURIComponent(`hold-${rejected.id}@example.com`)}`,
    ).expect(200);
    expect((byMail.body as { items: Row[] }).items.map((r) => r.id)).toEqual([
      rejected.id,
    ]);

    const first = await history(`?q=${tag}&limit=3`).expect(200);
    const firstBody = first.body as { items: Row[]; nextCursor: string };
    expect(firstBody.items).toHaveLength(3);
    expect(firstBody.nextCursor).toEqual(expect.any(String));
    const second = await history(
      `?q=${tag}&limit=3&cursor=${encodeURIComponent(firstBody.nextCursor)}`,
    ).expect(200);
    const secondBody = second.body as {
      items: Row[];
      nextCursor: string | null;
    };
    expect(secondBody.items).toHaveLength(1);
    expect(secondBody.nextCursor).toBeNull();
    expect(
      [...firstBody.items, ...secondBody.items].map((r) => r.id).sort(),
    ).toEqual([rejected.id, lapsed.id, expired.id, accepted.id].sort());

    await history('', techToken).expect(403);
  });

  it('AUT-4697: WHEN the car changed its owner before the booking is accepted THEN the customer pays', async () => {
    const plate = 'WOWNER4697';
    const { id } = await heldRequest({ plateNormalized: plate });
    const employer = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Old', last_name: 'Employer' },
    });
    const previous = await prisma.customer.create({
      data: { tenant_id: tenantId, first_name: 'Anton', last_name: 'Alt' },
    });
    const next = await makeRequester(id);
    const car = await makeCarWithPlate(plate, previous.id);
    await prisma.vehicleParty.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: car.id,
        customer_id: employer.id,
        role: 'BILL_TO',
      },
    });
    await request(app.getHttpServer())
      .patch(`/api/vehicles/${car.id}`)
      .set(headers(adminToken))
      .send({ customer_id: next.id })
      .expect(200);

    const order = await acceptedOrder(id);
    expect(order.bill_to_customer_id).toBeNull();
  });
});
