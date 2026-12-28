import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createMemberBearer,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** Any one-day window works for the 403 check; derive it from the clock instead of a calendar literal. */
const PLANNER_FROM = new Date(new Date().setUTCHours(0, 0, 0, 0));

describe('Workshop planner next free slots (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let bayId: string;
  let salesToken: string;
  let mechanicToken: string;
  let accountingBearer: string;
  let otherTenantId: string;
  let otherBayId: string;
  let techUserId: string | undefined;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'workshop-slots');
    tenantId = tenant.tenantId;
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const authService = app.get(AuthService);
    salesToken = createTestAuthToken(authService, tenant, { role: 'SALES' });
    accountingBearer = await createMemberBearer(
      basePrisma,
      authService,
      tenant,
      'ACCOUNTING',
    );
    const techFirebaseUid = `slots-tech-${randomUUID()}`;
    const techEmail = `${techFirebaseUid}@example.com`;
    const techUser = await basePrisma.user.create({
      data: { firebaseUid: techFirebaseUid, email: techEmail },
    });
    techUserId = techUser.id;
    await seedTestTenantMember(basePrisma, {
      tenantId,
      userId: techUser.id,
      role: 'TECH',
    });
    mechanicToken = authService.createTestToken({
      sub: techFirebaseUid,
      email: techEmail,
      tenantId,
      role: 'TECH',
    });
    bayId = (
      await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          name: 'Slot Bay',
          is_active: true,
          sort_order: 1,
        },
      })
    ).id;

    const other = await createTestTenant(basePrisma, 'workshop-slots-other');
    otherTenantId = other.tenantId;
    const otherPrisma = createTenantAwarePrisma(basePrisma, otherTenantId);
    otherBayId = (
      await otherPrisma.bay.create({
        data: {
          tenant_id: otherTenantId,
          site_id: await resolveTestMainSiteId(basePrisma, otherTenantId),
          name: 'Foreign Bay',
          is_active: true,
          sort_order: 1,
        },
      })
    ).id;
  });

  afterAll(async () => {
    for (const id of [tenantId, otherTenantId]) {
      if (id) {
        await cleanupTestTenantGraph(basePrisma, id);
      }
    }
    if (techUserId) {
      await basePrisma.user
        .delete({ where: { id: techUserId } })
        .catch(() => undefined);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('lets SALES list the next free slots of the active site', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/workshop/planner/slots?durationMinutes=180&limit=3')
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(200);

    expect(res.body.durationMinutes).toBeGreaterThanOrEqual(180);
    expect(res.body.slots.length).toBeGreaterThan(0);
    expect(res.body.slots.length).toBeLessThanOrEqual(3);
    expect(res.body.slots[0]).toMatchObject({
      bayId,
      bayName: 'Slot Bay',
    });
    const [first, second] = res.body.slots;
    if (second) {
      expect(new Date(second.startAt).getTime()).toBeGreaterThanOrEqual(
        new Date(first.endAt).getTime(),
      );
    }
  });

  it('proposes multi-day windows for work longer than a day only when asked', async () => {
    const search = (query: string) =>
      request(app.getHttpServer())
        .get(`/api/workshop/planner/slots?durationMinutes=720${query}`)
        .set('Authorization', `Bearer ${salesToken}`)
        .expect(200);

    const single = await search('');
    expect(single.body.workdayMinutes).toBeLessThan(720);
    expect(single.body.slots).toEqual([]);

    const multi = await search('&multiDay=true');
    expect(multi.body.slots.length).toBeGreaterThan(0);
    const [slot] = multi.body.slots;
    expect(
      new Date(slot.endAt).getTime() - new Date(slot.startAt).getTime(),
    ).toBeGreaterThan(720 * 60_000);
  });

  it.each([
    '/api/workshop/planner/slots?durationMinutes=180',
    `/api/workshop/planner?from=${PLANNER_FROM.toISOString()}&to=${new Date(PLANNER_FROM.getTime() + 86_400_000).toISOString()}`,
  ])('returns 403 on %s for a role without planner access', async (url) => {
    await request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${mechanicToken}`)
      .expect(403);
  });

  it.each([
    '/api/workshop/planner/slots?durationMinutes=180',
    `/api/workshop/planner?from=${PLANNER_FROM.toISOString()}&to=${new Date(PLANNER_FROM.getTime() + 86_400_000).toISOString()}`,
  ])('returns 403 on %s for ACCOUNTING without planner.read', async (url) => {
    await request(app.getHttpServer())
      .get(url)
      .set('Authorization', accountingBearer)
      .expect(403);
  });

  it('keeps the planner grid readable for SALES', async () => {
    await request(app.getHttpServer())
      .get(
        `/api/workshop/planner?from=${PLANNER_FROM.toISOString()}&to=${new Date(PLANNER_FROM.getTime() + 86_400_000).toISOString()}`,
      )
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(200);
  });

  it('rejects a missing or out-of-range duration with 400', async () => {
    await request(app.getHttpServer())
      .get('/api/workshop/planner/slots')
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/workshop/planner/slots?durationMinutes=5')
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(400);
  });

  it.each(
    [100, -100].map(
      (offset) => `${new Date().getUTCFullYear() + offset}-06-15`,
    ),
  )(
    'AUT-1914: fromDate %s is outside the allowed range and gives 400 with a code',
    async (fromDate) => {
      const res = await request(app.getHttpServer())
        .get(
          `/api/workshop/planner/slots?durationMinutes=180&fromDate=${fromDate}`,
        )
        .set('Authorization', `Bearer ${salesToken}`)
        .expect(400);
      expect(res.body.code).toBe('WORKSHOP_DATE_OUT_OF_RANGE');
    },
  );

  it('filters by time of day and weekday and pages on with `after`', async () => {
    const list = async (query: string) =>
      (
        await request(app.getHttpServer())
          .get(
            `/api/workshop/planner/slots?durationMinutes=60&limit=2&${query}`,
          )
          .set('Authorization', `Bearer ${salesToken}`)
          .expect(200)
      ).body as { slots: { startAt: string }[]; hasMore: boolean };

    const first = await list('timeOfDay=morning&weekdays=1,2,3,4,5');
    expect(first.slots.length).toBeGreaterThan(0);
    expect(first.hasMore).toBe(true);

    const last = first.slots[first.slots.length - 1].startAt;
    const next = await list(
      `timeOfDay=morning&weekdays=1,2,3,4,5&after=${last}`,
    );
    expect(new Date(next.slots[0].startAt).getTime()).toBeGreaterThan(
      new Date(last).getTime(),
    );
  });

  it.each([
    'timeOfDay=evening',
    'weekdays=8',
    'after=yesterday',
    'after=2026-W50-3',
    'maxPerDay=0',
  ])('rejects %s with 400', async (query) => {
    await request(app.getHttpServer())
      .get(`/api/workshop/planner/slots?durationMinutes=60&${query}`)
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(400);
  });

  it('AUT-3842: offers the lift before an earlier listed alignment rig, and only the rig when it is selected', async () => {
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const rig = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: 'Alignment Rig',
        kind: 'ALIGNMENT',
        sort_order: 0,
      },
    });
    const lift = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: 'Lift',
        kind: 'LIFT',
        sort_order: 2,
      },
    });
    const bayIds = async (query: string) => {
      const res = await request(app.getHttpServer())
        .get(`/api/workshop/planner/slots?durationMinutes=180${query}`)
        .set('Authorization', `Bearer ${salesToken}`)
        .expect(200);
      const slots = res.body.slots as { bayId: string }[];
      return [...new Set(slots.map((slot) => slot.bayId))];
    };

    try {
      await expect(bayIds('')).resolves.toEqual([lift.id]);
      await expect(bayIds(`&bayId=${rig.id}`)).resolves.toEqual([rig.id]);
    } finally {
      await prisma.bay.deleteMany({
        where: { tenant_id: tenantId, id: { in: [rig.id, lift.id] } },
      });
    }
  });

  it('does not expose a bay of another tenant', async () => {
    await request(app.getHttpServer())
      .get(`/api/workshop/planner/slots?durationMinutes=60&bayId=${otherBayId}`)
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(404);
  });
});
