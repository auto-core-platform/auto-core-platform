import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const MECHANICS_PATH = '/api/reports/workshop-kpis/mechanics';

describe('Workshop KPI reports (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let foreignTenantId: string;
  let tenantSiteId: string;
  let unassignedSiteId: string;
  let foreignSiteId: string;
  let adminToken: string;
  let ownerToken: string;
  let salesToken: string;
  let techToken: string;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(prisma, 'workshop-kpi');
    tenantId = tenant.tenantId;
    adminToken = createTestAuthToken(auth, tenant);
    const foreignTenant = await createTestTenant(prisma, 'workshop-kpi-foreign');
    foreignTenantId = foreignTenant.tenantId;

    tenantSiteId = await runWithTenantContext(tenantId, async () => {
      const site = await prisma.site.findFirstOrThrow({ where: { tenant_id: tenantId }, select: { id: true } });
      const legalEntity = await prisma.legalEntity.findFirstOrThrow({ where: { tenant_id: tenantId }, select: { id: true } });
      const secondSite = await prisma.site.create({
        data: {
          tenant_id: tenantId, legal_entity_id: legalEntity.id, code: 'SECOND', name: 'Second site',
          timezone: 'Europe/Vienna', slot_minutes: 30, holiday_country_iso: 'AT', is_active: true,
        },
      });
      unassignedSiteId = secondSite.id;
      return site.id;
    });
    foreignSiteId = await runWithTenantContext(foreignTenant.tenantId, async () => (
      await prisma.site.findFirstOrThrow({ where: { tenant_id: foreignTenant.tenantId }, select: { id: true } })
    ).id);

    await runWithTenantContext(tenantId, async () => {
      const ownerFirebaseUid = `kpi-owner-${tenantId}`;
      const owner = await prisma.user.create({ data: { firebaseUid: ownerFirebaseUid, email: `kpi-owner-${tenantId}@test.local` } });
      await seedTestTenantMember(prisma, { tenantId, userId: owner.id, role: 'OWNER' });
      await prisma.siteMembership.create({ data: { tenant_id: tenantId, user_id: owner.id, site_id: tenantSiteId, is_active: true } });
      ownerToken = auth.createTestToken({ sub: ownerFirebaseUid, email: owner.email, tenantId, role: 'OWNER' });

      const salesFirebaseUid = `kpi-sales-${tenantId}`;
      const user = await prisma.user.create({ data: { firebaseUid: salesFirebaseUid, email: `kpi-sales-${tenantId}@test.local` } });
      await seedTestTenantMember(prisma, { tenantId, userId: user.id, role: 'SALES' });
      await prisma.siteMembership.create({ data: { tenant_id: tenantId, user_id: user.id, site_id: tenantSiteId, is_active: true } });
      salesToken = auth.createTestToken({ sub: salesFirebaseUid, email: user.email, tenantId, role: 'SALES' });

      const techFirebaseUid = `kpi-tech-${tenantId}`;
      const tech = await prisma.user.create({ data: { firebaseUid: techFirebaseUid, email: `kpi-tech-${tenantId}@test.local` } });
      await seedTestTenantMember(prisma, { tenantId, userId: tech.id, role: 'TECH' });
      await prisma.siteMembership.create({ data: { tenant_id: tenantId, user_id: tech.id, site_id: tenantSiteId, is_active: true } });
      techToken = auth.createTestToken({ sub: techFirebaseUid, email: tech.email, tenantId, role: 'TECH' });
    });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(prisma, tenantId);
    if (foreignTenantId) await cleanupTestTenantGraph(prisma, foreignTenantId);
    await teardownTestApp(app);
  });

  function report(token: string, siteId = tenantSiteId, path = '/api/reports/workshop-kpis') {
    return request(app.getHttpServer())
      .get(path)
      .query({ siteId, from: '2026-01-01', to: '2026-01-31', groupBy: 'mechanic' })
      .set('Authorization', `Bearer ${token}`);
  }

  it.each(['OWNER', 'ADMIN', 'SALES'])('permits %s to read an authorized site', async (role) => {
    const token = role === 'OWNER' ? ownerToken : role === 'SALES' ? salesToken : adminToken;
    await report(token).expect(200);
  });

  it('returns attendance figures to OWNER and ADMIN (hr.attendance.read) and null to SALES', async () => {
    for (const token of [ownerToken, adminToken]) {
      const { body } = await report(token).expect(200);
      expect(body.totals).toMatchObject({ attended_hours: '0.00', missing_attendance_days: 0 });
    }
    const { body } = await report(salesToken).expect(200);
    expect(body.totals).toMatchObject({
      attended_hours: null,
      presence_utilisation_percent: null,
      missing_attendance_days: null,
    });
  });

  it('denies TECH', async () => {
    await report(techToken).expect(403);
    await report(techToken, tenantSiteId, MECHANICS_PATH).expect(403);
  });

  // AUT-1988: per-employee figures need report.workshop_kpi.mechanic.read (OWNER/ADMIN); SALES keeps totals only.
  it.each(['OWNER', 'ADMIN'])('permits %s on the mechanics route', async (role) => {
    await report(role === 'OWNER' ? ownerToken : adminToken, tenantSiteId, MECHANICS_PATH).expect(200);
  });

  it('denies SALES the mechanics route', async () => {
    await report(salesToken, tenantSiteId, MECHANICS_PATH).expect(403);
  });

  it('gives SALES totals without mechanic rows, names or running entries', async () => {
    const { body } = await report(salesToken).expect(200);
    expect(body.data).toEqual([]);
    expect(body.totals).toBeDefined();
    expect(body.meta.unassigned_mechanics).toEqual([]);
    expect(body.open_labor_entries).toEqual([]);
    expect(JSON.stringify(body)).not.toContain('"mechanic_name":"');
  });

  it('isolates unauthorized sites within and across tenants', async () => {
    await report(adminToken, unassignedSiteId).expect(404);
    await report(adminToken, foreignSiteId).expect(404);
  });

  it('validates the date range and grouping query', async () => {
    await request(app.getHttpServer()).get('/api/reports/workshop-kpis')
      .query({ siteId: tenantSiteId, from: '2026-02-01', to: '2026-01-01' })
      .set('Authorization', `Bearer ${adminToken}`).expect(400);
    await request(app.getHttpServer()).get('/api/reports/workshop-kpis')
      .query({ siteId: tenantSiteId, from: '2026-01-01', to: '2026-01-31', groupBy: 'day' })
      .set('Authorization', `Bearer ${adminToken}`).expect(400);
  });
  describe('KPI targets (AUT-1979)', () => {
    const targets = (token: string, siteId = tenantSiteId) =>
      request(app.getHttpServer())
        .get('/api/reports/workshop-kpi-targets')
        .query({ siteId })
        .set('Authorization', `Bearer ${token}`);
    const setTargets = (token: string, body: object, siteId = tenantSiteId) =>
      request(app.getHttpServer())
        .put('/api/reports/workshop-kpi-targets')
        .query({ siteId })
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    it('returns null targets before any is maintained', async () => {
      const { body } = await targets(adminToken).expect(200);
      expect(body).toEqual({ siteId: tenantSiteId, utilisationTargetPercent: null, productivityTargetPercent: null });
    });

    it('lets OWNER and ADMIN save, keep and clear targets; SALES may read but not write', async () => {
      await setTargets(adminToken, { utilisationTargetPercent: 85, productivityTargetPercent: 100 }).expect(200);
      const kept = await setTargets(ownerToken, { utilisationTargetPercent: 80 }).expect(200);
      expect(kept.body).toMatchObject({ utilisationTargetPercent: '80.00', productivityTargetPercent: '100.00' });
      const read = await targets(salesToken).expect(200);
      expect(read.body.utilisationTargetPercent).toBe('80.00');
      await setTargets(salesToken, { utilisationTargetPercent: 10 }).expect(403);
      const cleared = await setTargets(adminToken, { utilisationTargetPercent: null }).expect(200);
      expect(cleared.body).toMatchObject({ utilisationTargetPercent: null, productivityTargetPercent: '100.00' });
    });

    it('denies TECH for read and write', async () => {
      await targets(techToken).expect(403);
      await setTargets(techToken, { utilisationTargetPercent: 90 }).expect(403);
    });

    it('rejects out-of-range values with WORKSHOP_KPI_TARGET_INVALID', async () => {
      const { body } = await setTargets(adminToken, { utilisationTargetPercent: 500 }).expect(400);
      expect(body.code).toBe('WORKSHOP_KPI_TARGET_INVALID');
    });

    it('isolates unauthorized and foreign sites with WORKSHOP_KPI_TARGET_SITE_NOT_FOUND', async () => {
      for (const siteId of [unassignedSiteId, foreignSiteId]) {
        const read = await targets(adminToken, siteId).expect(404);
        expect(read.body.code).toBe('WORKSHOP_KPI_TARGET_SITE_NOT_FOUND');
        await setTargets(adminToken, { utilisationTargetPercent: 90 }, siteId).expect(404);
      }
    });
  });
});
