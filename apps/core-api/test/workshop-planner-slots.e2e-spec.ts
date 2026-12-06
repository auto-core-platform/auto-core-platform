import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Workshop planner next free slots (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let bayId: string;
  let salesToken: string;
  let mechanicToken: string;
  let otherTenantId: string;
  let otherBayId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'workshop-slots');
    tenantId = tenant.tenantId;
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const authService = app.get(AuthService);
    salesToken = createTestAuthToken(authService, tenant, { role: 'SALES' });
    mechanicToken = createTestAuthToken(authService, tenant, {
      role: 'MECHANIC',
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

  it('returns 403 for a role without planner access', async () => {
    await request(app.getHttpServer())
      .get('/api/workshop/planner/slots?durationMinutes=180')
      .set('Authorization', `Bearer ${mechanicToken}`)
      .expect(403);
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

  it('does not expose a bay of another tenant', async () => {
    await request(app.getHttpServer())
      .get(
        `/api/workshop/planner/slots?durationMinutes=60&bayId=${otherBayId}`,
      )
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(404);
  });
});
