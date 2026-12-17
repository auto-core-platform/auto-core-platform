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
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

async function connect(baseUrl: string, token: string): Promise<Socket> {
  const socket = io(`${baseUrl}/dashboard-realtime`, {
    path: '/api/socket.io',
    transports: ['websocket'],
    reconnection: false,
    auth: { token },
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return socket;
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expect(condition()).toBe(true);
}

const OPENING_HOURS = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  isClosed: weekday === 7,
  openTime: '07:30',
  closeTime: '17:00',
}));

/** AUT-2605: bays and site settings reach open boards through BAY and SITE events, never TECH. */
describe('Bay and site realtime events (AUT-2605 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let adminSocket: Socket;
  let techSocket: Socket;
  let siteId: string;
  const adminEvents: DashboardEntityUpdatedPayload[] = [];
  const techEvents: DashboardEntityUpdatedPayload[] = [];
  const auth = () => ({ Authorization: `Bearer ${tenant.authToken}` });

  beforeAll(async () => {
    app = await createE2eApp();
    await app.listen(0);
    const baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    prisma = app.get(PrismaService);
    tenant = await createE2eTenant(app, prisma, 'bay-site-rt');
    const techBearer = await createMemberBearer(
      prisma,
      app.get(AuthService),
      { ...tenant, firebaseUid: '', email: '', role: 'TECH' },
      'TECH',
    );
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const techUser = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-tech-${tenant.tenantId}` },
      select: { id: true },
    });
    await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: techUser.id,
          site_id: siteId,
          is_active: true,
        },
      }),
    );
    adminSocket = await connect(baseUrl, tenant.authToken);
    techSocket = await connect(baseUrl, techBearer);
    adminSocket.on(DASHBOARD_ENTITY_UPDATED_EVENT, (p) => adminEvents.push(p));
    techSocket.on(DASHBOARD_ENTITY_UPDATED_EVENT, (p) => techEvents.push(p));
  });

  afterAll(async () => {
    adminSocket?.disconnect();
    techSocket?.disconnect();
    if (tenant) {
      await cleanupTestTenantGraph(prisma, tenant.tenantId);
    }
    if (app) {
      await teardownTestApp(app, prisma);
    }
  });

  const bayEvents = (bayId: string) =>
    adminEvents.filter((e) => e.type === 'BAY' && e.entityId === bayId);

  it('WHEN a bay is created, renamed, deactivated and activated THEN each change emits a BAY event with entityId and siteId and no bay data', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/bays')
      .set(auth())
      .send({ name: 'Pilot customer bay' })
      .expect(201);
    const bayId = created.body.id as string;
    await waitFor(() => bayEvents(bayId).length >= 1);

    for (const body of [
      { name: 'Pilot customer bay renamed' },
      { isActive: false },
      { isActive: true },
    ]) {
      const before = bayEvents(bayId).length;
      await request(app.getHttpServer())
        .patch(`/api/bays/${bayId}`)
        .set(auth())
        .send(body)
        .expect(200);
      await waitFor(() => bayEvents(bayId).length > before);
    }

    for (const event of bayEvents(bayId)) {
      expect(Object.keys(event).sort()).toEqual(
        ['action', 'entityId', 'siteId', 'timestamp', 'type'].sort(),
      );
      expect(event.siteId).toBe(siteId);
    }
    expect(JSON.stringify(adminEvents)).not.toContain('Pilot customer');
  });

  it('WHEN slotMinutes and opening hours change THEN a SITE event names the site, without settings content', async () => {
    const before = adminEvents.filter((e) => e.type === 'SITE').length;
    await request(app.getHttpServer())
      .put('/api/workshop/settings')
      .set(auth())
      .send({
        timezone: 'Europe/Vienna',
        slotMinutes: 15,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: OPENING_HOURS,
      })
      .expect(200);
    await waitFor(
      () => adminEvents.filter((e) => e.type === 'SITE').length > before,
    );
    const site = adminEvents.filter((e) => e.type === 'SITE').pop();
    expect(site).toEqual(
      expect.objectContaining({
        type: 'SITE',
        action: 'UPDATED',
        entityId: siteId,
        siteId,
      }),
    );
    expect(Object.keys(site ?? {}).sort()).toEqual(
      ['action', 'entityId', 'siteId', 'timestamp', 'type'].sort(),
    );
  });

  it('WHEN bay and site events have arrived THEN the TECH socket has received none of them', () => {
    expect(adminEvents.some((e) => e.type === 'BAY')).toBe(true);
    expect(techEvents.filter((e) => ['BAY', 'SITE'].includes(e.type))).toEqual(
      [],
    );
  });
});
