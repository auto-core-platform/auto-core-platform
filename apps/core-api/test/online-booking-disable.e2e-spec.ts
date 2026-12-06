import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { findOccupyingHolds } from '../src/workshop/workshop-booking-holds.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createMemberBearer,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

describe('Online booking switch-off closes open requests (AUT-1877 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let otherPrisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let tenantId: string;
  let siteId: string;
  let typeId: string;
  let bayId: string;
  let headers: Record<string, string>;
  let salesHeaders: Record<string, string>;

  async function seed(
    db: PrismaService,
    ids: { tenantId: string; siteId: string; typeId: string; bayId: string },
    status: 'HELD' | 'PENDING_VERIFICATION',
    dayOffset: number,
    email?: string,
  ): Promise<string> {
    const id = randomUUID();
    const held = status === 'HELD';
    const start = new Date(Date.now() + (3 + dayOffset) * 86_400_000);
    start.setUTCMinutes(0, 0, 0);
    await db.workshopBookingRequest.create({
      data: {
        id,
        tenant_id: ids.tenantId,
        site_id: ids.siteId,
        status,
        appointment_type_id: ids.typeId,
        customer_name: 'Max Muster',
        email: email ?? `kunde-${id.slice(0, 8)}@example.com`,
        email_normalized: email ?? `kunde-${id.slice(0, 8)}@example.com`,
        plate: 'W 1 AA',
        plate_normalized: 'W1AA',
        locale: 'de',
        verified_at: held ? new Date() : null,
        bay_id: held ? ids.bayId : null,
        scheduled_start_at: held ? start : null,
        scheduled_end_at: held ? new Date(start.getTime() + 3_600_000) : null,
        hold_expires_at: held ? new Date(Date.now() + 86_400_000) : null,
        pending_expires_at: new Date(Date.now() + 15 * 60_000),
      },
    });
    return id;
  }

  async function prepare(t: TestTenantResult, db: PrismaService) {
    const site = await resolveTestMainSiteId(basePrisma, t.tenantId);
    await db.tenant.update({
      where: { id: t.tenantId },
      data: { online_booking_enabled: true },
    });
    const type = await db.workshopAppointmentType.create({
      data: {
        tenant_id: t.tenantId,
        name: 'Inspection',
        default_duration_minutes: 60,
        is_online_bookable: true,
      },
    });
    const bay = await db.bay.create({
      data: {
        tenant_id: t.tenantId,
        site_id: site,
        name: 'Bay 1',
        sort_order: 1,
      },
    });
    return {
      tenantId: t.tenantId,
      siteId: site,
      typeId: type.id,
      bayId: bay.id,
    };
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'aut1877a');
    other = await createTestTenant(basePrisma, 'aut1877b');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    otherPrisma = createTenantAwarePrisma(basePrisma, other.tenantId);
    const ids = await prepare(tenant, prisma);
    siteId = ids.siteId;
    typeId = ids.typeId;
    bayId = ids.bayId;
    const token = createTestAuthToken(authService, tenant, { role: 'ADMIN' });
    headers = {
      Authorization: `Bearer ${token}`,
      'x-tenant-id': tenantId,
      'x-site-id': siteId,
    };
    const sales = await createMemberBearer(
      basePrisma,
      authService,
      tenant,
      'SALES',
    );
    salesHeaders = {
      Authorization: sales.startsWith('Bearer ') ? sales : `Bearer ${sales}`,
      'x-tenant-id': tenantId,
      'x-site-id': siteId,
    };
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    if (other) await cleanupTestTenantGraph(basePrisma, other.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('WHEN online booking is switched off THEN open requests close with ONLINE_BOOKING_DISABLED, the bay is free and each verified customer gets one mail (tenant-scoped)', async () => {
    const held = await seed(
      prisma,
      { tenantId, siteId, typeId, bayId },
      'HELD',
      10,
    );
    const pending = await seed(
      prisma,
      { tenantId, siteId, typeId, bayId },
      'PENDING_VERIFICATION',
      11,
    );
    const otherIds = await prepare(other, otherPrisma);
    const foreign = await seed(otherPrisma, otherIds, 'HELD', 10);

    const before = await request(app.getHttpServer())
      .get('/api/online-booking/settings')
      .set(headers)
      .expect(200);
    expect(before.body.openRequestCount).toBe(2);

    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(headers)
      .send({ enabled: false })
      .expect(200);

    const rows = await prisma.workshopBookingRequest.findMany({
      where: { id: { in: [held, pending] } },
    });
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.status).toBe('EXPIRED');
      expect(row.reason).toBe('ONLINE_BOOKING_DISABLED');
    }
    const holds = await findOccupyingHolds(prisma, {
      tenantId,
      siteId,
      now: new Date(),
      bayId,
    });
    expect(holds).toEqual([]);

    const heldMails = await prisma.notificationOutbox.findMany({
      where: { tenant_id: tenantId, source_entity_id: held },
    });
    expect(heldMails).toHaveLength(1);
    expect(heldMails[0].event_type).toBe('ONLINE_BOOKING_REJECTED');
    const pendingMails = await prisma.notificationOutbox.findMany({
      where: { tenant_id: tenantId, source_entity_id: pending },
    });
    expect(pendingMails).toHaveLength(0);

    const untouched = await otherPrisma.workshopBookingRequest.findFirst({
      where: { id: foreign },
    });
    expect(untouched?.status).toBe('HELD');
  });

  it('WHEN no request is open THEN switching off changes nothing else and the count is 0', async () => {
    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(headers)
      .send({ enabled: true })
      .expect(200);
    const on = await request(app.getHttpServer())
      .get('/api/online-booking/settings')
      .set(headers)
      .expect(200);
    expect(on.body.openRequestCount).toBe(0);
    const off = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(headers)
      .send({ enabled: false })
      .expect(200);
    expect(off.body).toMatchObject({ enabled: false, openRequestCount: 0 });
  });

  it('Role matrix: WHEN a non-admin tries to switch off THEN 403 and the open request stays HELD', async () => {
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: true },
    });
    const held = await seed(
      prisma,
      { tenantId, siteId, typeId, bayId },
      'HELD',
      12,
    );
    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(salesHeaders)
      .send({ enabled: false })
      .expect(403);
    const row = await prisma.workshopBookingRequest.findFirst({
      where: { id: held },
    });
    expect(row?.status).toBe('HELD');
    const settings = await request(app.getHttpServer())
      .get('/api/online-booking/settings')
      .set(salesHeaders)
      .expect(200);
    expect(settings.body.openRequestCount).toBe(1);
  });

  it('WHEN one customer holds two requests THEN both close but exactly one closing mail is queued', async () => {
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: true },
    });
    const email = 'doppelt@example.com';
    const first = await seed(
      prisma,
      { tenantId, siteId, typeId, bayId },
      'HELD',
      20,
      email,
    );
    const second = await seed(
      prisma,
      { tenantId, siteId, typeId, bayId },
      'HELD',
      21,
      email,
    );
    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(headers)
      .send({ enabled: false })
      .expect(200);
    const rows = await prisma.workshopBookingRequest.findMany({
      where: { id: { in: [first, second] } },
    });
    expect(rows.map((row) => row.reason)).toEqual([
      'ONLINE_BOOKING_DISABLED',
      'ONLINE_BOOKING_DISABLED',
    ]);
    const mails = await prisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        event_type: 'ONLINE_BOOKING_REJECTED',
        source_entity_id: { in: [first, second] },
      },
    });
    expect(mails).toHaveLength(1);
  });
});
