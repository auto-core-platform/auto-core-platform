import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  formatLocalDate,
  isoWeekdayFromUtcDate,
  parseLocalDate,
  zonedWallClockToUtc,
} from '../src/workshop/workshop-planner.time.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ZONE = 'Europe/Vienna';

/** AUT-4622: bring time separate from the work, with a limit per quarter hour. */
describe('Workshop bring time (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;
  let token: string;
  let bayIds: string[] = [];
  let weekOffset = 1;

  const api = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });

  /** The Wednesday `weekOffset` weeks ahead, so every test has its own day. */
  function nextWednesday(): string {
    const at = new Date(Date.now() + weekOffset++ * 7 * 24 * 3600_000);
    const { year, month, day } = parseLocalDate(formatLocalDate(at, ZONE));
    const shift = 3 - isoWeekdayFromUtcDate(year, month, day);
    return new Date(Date.UTC(year, month - 1, day + shift))
      .toISOString()
      .slice(0, 10);
  }

  function at(date: string, time: string): string {
    const { year, month, day } = parseLocalDate(date);
    const [hour, minute] = time.split(':').map(Number);
    return zonedWallClockToUtc(ZONE, year, month, day, hour, minute)
      .toISOString();
  }

  async function orderBody(
    date: string,
    bay: number,
    start = '11:00',
    extra: Record<string, unknown> = {},
  ) {
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Max',
        last_name: 'Mustermann',
        type: 'PRIVATE',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        email: `bring-${randomUUID()}@example.test`,
        contact_email_ok: true,
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `VIN-${randomUUID()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customer.id,
      },
    });
    const [hour] = start.split(':').map(Number);
    return {
      customerId: customer.id,
      vehicleId: vehicle.id,
      status: 'SCHEDULED',
      bayId: bayIds[bay],
      scheduledStartAt: at(date, start),
      scheduledEndAt: at(date, `${hour + 1}:${start.split(':')[1]}`),
      ...extra,
    };
  }

  const book = async (
    date: string,
    bay: number,
    start?: string,
    extra?: Record<string, unknown>,
  ) =>
    api()
      .post('/api/workshop/orders')
      .set(auth())
      .send(await orderBody(date, bay, start, extra));

  async function configure(
    bringTimeDefault: string | null,
    bringLimitPerQuarter: number | null,
  ) {
    const current = await api().get('/api/workshop/settings').set(auth());
    const res = await api()
      .put('/api/workshop/settings')
      .set(auth())
      .send({ ...current.body, bringTimeDefault, bringLimitPerQuarter });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ bringTimeDefault, bringLimitPerQuarter });
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut-4622');
    tenantId = tenant.tenantId;
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    token = app.get(AuthService).createTestToken({
      sub: tenant.firebaseUid,
      email: tenant.email,
      tenantId,
      role: 'ADMIN',
    });
    bayIds = [];
    for (let index = 0; index < 6; index += 1) {
      const bay = await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          name: `Bring ${index}`,
          is_active: true,
          sort_order: index,
        },
      });
      bayIds.push(bay.id);
    }
  });

  afterAll(async () => {
    if (basePrisma && tenantId)
      await cleanupTestTenantGraph(basePrisma, tenantId);
    if (app) await teardownTestApp(app);
  });

  it('keeps the start of the work for a site without settings', async () => {
    await configure(null, null);
    const res = await book(nextWednesday(), 0);
    expect(res.status).toBe(201);
    expect(res.body.bring_at).toBeNull();
  });

  it('work at 11:00 with default 07:30: the mail says 07:30, the planner starts at 11:00', async () => {
    await configure('07:30', null);
    const date = nextWednesday();
    const res = await book(date, 0);
    expect(res.status).toBe(201);
    expect(res.body.bring_at).toBe(at(date, '07:30'));

    const mail = await api()
      .post(`/api/workshop/orders/${res.body.id}/appointment-confirmation`)
      .set(auth());
    expect(mail.body).toMatchObject({ status: 'QUEUED' });
    const row = await prisma.notificationOutbox.findFirstOrThrow({
      where: { tenant_id: tenantId, workshop_order_id: res.body.id },
    });
    expect(row.body).toContain('07:30');
    expect(row.body).not.toContain('11:00');

    const planner = await api()
      .get('/api/workshop/planner')
      .query({ from: at(date, '00:00'), to: at(date, '23:00') })
      .set(auth());
    const booking = planner.body.bookings.find(
      (entry: { orderId: string }) => entry.orderId === res.body.id,
    );
    expect(booking).toMatchObject({
      scheduledStartAt: at(date, '11:00'),
      bringAt: at(date, '07:30'),
    });
  });

  it('gives a waiting customer the start of the work', async () => {
    await configure('07:30', null);
    const res = await book(nextWednesday(), 0, '11:00', {
      customerWaits: true,
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ bring_at: null, customer_waits: true });
  });

  it('limit 2: the third booking at 07:30 is offered 07:45 and can be booked anyway', async () => {
    await configure('07:30', 2);
    const date = nextWednesday();
    expect((await book(date, 0)).status).toBe(201);
    expect((await book(date, 1)).status).toBe(201);

    const third = await book(date, 2);
    expect(third.status).toBe(409);
    expect(third.body).toMatchObject({
      code: 'WORKSHOP_BRING_SLOT_FULL',
      nextBringAt: at(date, '07:45'),
    });

    const over = await book(date, 2, '11:00', { allowBringOverLimit: true });
    expect(over.status).toBe(201);
    const proposed = await book(date, 3, '11:00', {
      bringAt: at(date, '07:45'),
    });
    expect(proposed.status).toBe(201);
  });

  it('two bookings at once do not both take the last place without the question', async () => {
    await configure('07:30', 1);
    const date = nextWednesday();
    const [first, second] = await Promise.all([book(date, 0), book(date, 1)]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
  });

  it('asks before a move changes a typed time, and moves a default time by the rule', async () => {
    await configure('07:30', null);
    const date = nextWednesday();
    const later = nextWednesday();
    const byRule = await book(date, 0);
    const movedByRule = await api()
      .patch(`/api/workshop/orders/${byRule.body.id}`)
      .set(auth())
      .send({
        scheduledStartAt: at(later, '11:00'),
        scheduledEndAt: at(later, '12:00'),
      });
    expect(movedByRule.status).toBe(200);
    expect(movedByRule.body.bring_at).toBe(at(later, '07:30'));
    expect(movedByRule.body.reschedule_notice_from_start_at).toBe(
      at(date, '07:30'),
    );

    const typed = await book(date, 1, '11:00', { bringAt: at(date, '08:00') });
    const move = {
      scheduledStartAt: at(later, '14:00'),
      scheduledEndAt: at(later, '15:00'),
    };
    const asked = await api()
      .patch(`/api/workshop/orders/${typed.body.id}`)
      .set(auth())
      .send(move);
    expect(asked.status).toBe(409);
    expect(asked.body.code).toBe('WORKSHOP_BRING_DECISION_REQUIRED');

    const kept = await api()
      .patch(`/api/workshop/orders/${typed.body.id}`)
      .set(auth())
      .send({ ...move, keepBringAt: true });
    expect(kept.status).toBe(200);
    expect(kept.body.bring_at).toBe(at(later, '08:00'));
  });

  it('takes a time outside the opening hours only as a key drop and never after the start', async () => {
    await configure(null, null);
    const date = nextWednesday();
    const evening = at(date, '00:00');
    const dayBefore = new Date(Date.parse(evening) - 4 * 3600_000).toISOString();

    const refused = await book(date, 0, '11:00', { bringAt: dayBefore });
    expect(refused.status).toBe(400);
    expect(refused.body.code).toBe('WORKSHOP_BRING_OUTSIDE_HOURS');

    const late = await book(date, 0, '11:00', { bringAt: at(date, '12:00') });
    expect(late.body.code).toBe('WORKSHOP_BRING_AFTER_START');

    const dropped = await book(date, 0, '11:00', {
      bringAt: dayBefore,
      keyDrop: true,
    });
    expect(dropped.status).toBe(201);
    expect(dropped.body).toMatchObject({
      bring_at: dayBefore,
      key_drop: true,
    });
  });
});
