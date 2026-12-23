import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { AuthService } from '../src/auth/auth.service.js';
import {
  DASHBOARD_ENTITY_UPDATED_EVENT,
  type DashboardEntityUpdatedPayload,
} from '../src/dashboard-realtime/dashboard-events.types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Client = { socket: Socket; signals: DashboardEntityUpdatedPayload[] };

async function connect(baseUrl: string, token: string): Promise<Client> {
  const socket = io(`${baseUrl}/dashboard-realtime`, {
    path: '/api/socket.io',
    transports: ['websocket'],
    reconnection: false,
    auth: { token: token.replace(/^Bearer /, '') },
  });
  const signals: DashboardEntityUpdatedPayload[] = [];
  socket.on(
    DASHBOARD_ENTITY_UPDATED_EVENT,
    (payload: DashboardEntityUpdatedPayload) => {
      if (payload.type === 'WORKSHOP_CAPACITY') signals.push(payload);
    },
  );
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return { socket, signals };
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expect(condition()).toBe(true);
}

/** A weekday at least `days` ahead of the clock, as YYYY-MM-DD. */
function futureWeekday(days: number): string {
  const day = new Date(Date.now() + days * 86_400_000);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) {
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return day.toISOString().slice(0, 10);
}

describe('Dashboard realtime capacity signal (AUT-3829 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let otherTenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let owner: string;
  let sales: Client;
  let tech: Client;
  let accounting: Client;
  let stranger: Client;
  let siteId = '';
  let employeeId = '';

  beforeAll(async () => {
    app = await createE2eApp();
    await app.listen(0);
    const baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    prisma = app.get(PrismaService);
    tenant = await createE2eTenant(app, prisma, 'rt-capacity');
    otherTenant = await createE2eTenant(app, prisma, 'rt-capacity-other');
    owner = `Bearer ${tenant.authToken}`;
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);

    const bearer = (role: 'SALES' | 'TECH' | 'ACCOUNTING') =>
      createMemberBearer(
        prisma,
        app.get(AuthService),
        { ...tenant, firebaseUid: '', email: '', role },
        role,
      );
    // SALES reads the capacity but holds no HR permission.
    sales = await connect(baseUrl, await bearer('SALES'));
    tech = await connect(baseUrl, await bearer('TECH'));
    accounting = await connect(baseUrl, await bearer('ACCOUNTING'));
    stranger = await connect(baseUrl, otherTenant.authToken);

    employeeId = (
      await runWithTenantContext(tenant.tenantId, () =>
        seedTestEmployee(prisma, {
          tenantId: tenant.tenantId,
          name: 'Capacity Mechanic',
          role: 'MECHANIC',
          hiredOn: new Date(Date.now() - 400 * 86_400_000),
        }),
      )
    ).id;
  });

  afterAll(async () => {
    for (const client of [sales, tech, accounting, stranger]) {
      client?.socket.disconnect();
    }
    for (const created of [tenant, otherTenant]) {
      if (created) await cleanupTestTenantGraph(prisma, created.tenantId);
    }
    if (app) await teardownTestApp(app, prisma);
  });

  /** Runs one write over HTTP and returns the signal the SALES socket got for it. */
  async function signalAfter(write: () => Promise<unknown>) {
    // Let signals of earlier writes arrive before counting.
    await new Promise((resolve) => setTimeout(resolve, 200));
    const before = sales.signals.length;
    await write();
    await waitFor(() => sales.signals.length > before);
    return sales.signals[before];
  }

  const api = () => request(app.getHttpServer());

  const EXPECTED = {
    type: 'WORKSHOP_CAPACITY',
    action: 'UPDATED',
    bulk: true,
    timestamp: expect.any(String) as string,
  };

  it('WHEN sick leave is booked THEN the capacity reader gets a signal without id or reason', async () => {
    const day = futureWeekday(14);

    const signal = await signalAfter(() =>
      api()
        .post('/api/hr/leave')
        .set('Authorization', owner)
        .send({
          employeeId,
          startOn: day,
          endOn: day,
          leaveType: 'SICK',
          note: 'private reason',
        })
        .expect(201),
    );

    expect(signal).toEqual(EXPECTED);
  });

  it('WHEN a work schedule version is added THEN the signal follows', async () => {
    const days = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      isWorking: weekday <= 4,
      startTime: weekday <= 4 ? '08:00' : null,
      endTime: weekday <= 4 ? '12:00' : null,
      breakMinutes: 0,
    }));

    // A change of weekly minutes is only accepted from today on, in the site's time zone.
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Vienna',
    }).format(new Date());

    const signal = await signalAfter(() =>
      api()
        .post(`/api/hr/employees/${employeeId}/work-schedule`)
        .set('Authorization', owner)
        .send({ siteId, effectiveFrom: today, days })
        .expect(201),
    );

    expect(signal).toEqual(EXPECTED);
  });

  it('WHEN an employee is changed THEN the signal follows', async () => {
    const signal = await signalAfter(() =>
      api()
        .patch(`/api/employees/${employeeId}`)
        .set('Authorization', owner)
        .send({ isActive: false })
        .expect(200),
    );

    expect(signal).toEqual(EXPECTED);
  });

  it('WHEN a closing day is added and removed THEN each write sends the signal', async () => {
    let holidayId = '';

    const added = await signalAfter(async () => {
      const response = await api()
        .post('/api/workshop/holidays')
        .set('Authorization', owner)
        .send({ name: 'Company day', observedOn: futureWeekday(30) })
        .expect(201);
      holidayId = (response.body as { id: string }).id;
    });
    const removed = await signalAfter(() =>
      api()
        .delete(`/api/workshop/holidays/${holidayId}`)
        .set('Authorization', owner)
        .expect(200),
    );

    expect([added, removed]).toEqual([EXPECTED, EXPECTED]);
  });

  it('WHEN the opening hours are saved THEN the signal follows', async () => {
    const settings = (
      await api()
        .get('/api/workshop/settings')
        .set('Authorization', owner)
        .expect(200)
    ).body as {
      timezone: string;
      slotMinutes: number;
      holidayCountryIso: string;
      openingHours: {
        weekday: number;
        isClosed: boolean;
        openTime: string | null;
        closeTime: string | null;
      }[];
    };

    const signal = await signalAfter(() =>
      api()
        .put('/api/workshop/settings')
        .set('Authorization', owner)
        .send({
          timezone: settings.timezone,
          slotMinutes: settings.slotMinutes,
          holidayCountryIso: settings.holidayCountryIso,
          openingHours: settings.openingHours.map(
            ({ weekday, isClosed, openTime, closeTime }) => ({
              weekday,
              isClosed,
              openTime,
              closeTime,
            }),
          ),
        })
        .expect(200),
    );

    expect(signal).toEqual(EXPECTED);
  });

  it('WHEN a bay is created THEN the signal follows', async () => {
    const signal = await signalAfter(() =>
      api()
        .post('/api/bays')
        .set('Authorization', owner)
        .send({ name: 'Capacity bay' })
        .expect(201),
    );

    expect(signal).toEqual(EXPECTED);
  });

  it('WHEN all writes are done THEN TECH, ACCOUNTING and another tenant got no signal', () => {
    expect(sales.signals.length).toBeGreaterThanOrEqual(7);
    expect(tech.signals).toEqual([]);
    expect(accounting.signals).toEqual([]);
    expect(stranger.signals).toEqual([]);
  });
});
