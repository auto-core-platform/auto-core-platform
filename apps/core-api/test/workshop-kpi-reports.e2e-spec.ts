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
  seedTestEmployee,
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
    const foreignTenant = await createTestTenant(
      prisma,
      'workshop-kpi-foreign',
    );
    foreignTenantId = foreignTenant.tenantId;

    tenantSiteId = await runWithTenantContext(tenantId, async () => {
      const site = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId },
        select: { id: true },
      });
      const legalEntity = await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantId },
        select: { id: true },
      });
      const secondSite = await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: legalEntity.id,
          code: 'SECOND',
          name: 'Second site',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
      });
      unassignedSiteId = secondSite.id;
      return site.id;
    });
    foreignSiteId = await runWithTenantContext(
      foreignTenant.tenantId,
      async () =>
        (
          await prisma.site.findFirstOrThrow({
            where: { tenant_id: foreignTenant.tenantId },
            select: { id: true },
          })
        ).id,
    );

    await runWithTenantContext(tenantId, async () => {
      const ownerFirebaseUid = `kpi-owner-${tenantId}`;
      const owner = await prisma.user.create({
        data: {
          firebaseUid: ownerFirebaseUid,
          email: `kpi-owner-${tenantId}@test.local`,
        },
      });
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: owner.id,
        role: 'OWNER',
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: owner.id,
          site_id: tenantSiteId,
          is_active: true,
        },
      });
      ownerToken = auth.createTestToken({
        sub: ownerFirebaseUid,
        email: owner.email,
        tenantId,
        role: 'OWNER',
      });

      const salesFirebaseUid = `kpi-sales-${tenantId}`;
      const user = await prisma.user.create({
        data: {
          firebaseUid: salesFirebaseUid,
          email: `kpi-sales-${tenantId}@test.local`,
        },
      });
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: user.id,
        role: 'SALES',
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: tenantSiteId,
          is_active: true,
        },
      });
      salesToken = auth.createTestToken({
        sub: salesFirebaseUid,
        email: user.email,
        tenantId,
        role: 'SALES',
      });

      const techFirebaseUid = `kpi-tech-${tenantId}`;
      const tech = await prisma.user.create({
        data: {
          firebaseUid: techFirebaseUid,
          email: `kpi-tech-${tenantId}@test.local`,
        },
      });
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: tech.id,
        role: 'TECH',
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: tech.id,
          site_id: tenantSiteId,
          is_active: true,
        },
      });
      techToken = auth.createTestToken({
        sub: techFirebaseUid,
        email: tech.email,
        tenantId,
        role: 'TECH',
      });
    });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(prisma, tenantId);
    if (foreignTenantId) await cleanupTestTenantGraph(prisma, foreignTenantId);
    await teardownTestApp(app);
  });

  function report(
    token: string,
    siteId = tenantSiteId,
    path = '/api/reports/workshop-kpis',
  ) {
    return request(app.getHttpServer())
      .get(path)
      .query({
        siteId,
        from: '2026-01-01',
        to: '2026-01-31',
        groupBy: 'mechanic',
      })
      .set('Authorization', `Bearer ${token}`);
  }

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'permits %s to read an authorized site',
    async (role) => {
      const token =
        role === 'OWNER'
          ? ownerToken
          : role === 'SALES'
            ? salesToken
            : adminToken;
      await report(token).expect(200);
    },
  );

  it('returns attendance figures to OWNER and ADMIN (hr.attendance.read) and null to SALES', async () => {
    for (const token of [ownerToken, adminToken]) {
      const { body } = await report(token).expect(200);
      expect(body.totals).toMatchObject({
        attended_hours: '0.00',
        missing_attendance_days: 0,
      });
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
  it.each(['OWNER', 'ADMIN'])(
    'permits %s on the mechanics route',
    async (role) => {
      await report(
        role === 'OWNER' ? ownerToken : adminToken,
        tenantSiteId,
        MECHANICS_PATH,
      ).expect(200);
    },
  );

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
    await request(app.getHttpServer())
      .get('/api/reports/workshop-kpis')
      .query({ siteId: tenantSiteId, from: '2026-02-01', to: '2026-01-01' })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/reports/workshop-kpis')
      .query({
        siteId: tenantSiteId,
        from: '2026-01-01',
        to: '2026-01-31',
        groupBy: 'day',
      })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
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
      expect(body).toEqual({
        siteId: tenantSiteId,
        utilisationTargetPercent: null,
        productivityTargetPercent: null,
      });
    });

    it('lets OWNER and ADMIN save, keep and clear targets; SALES may read but not write', async () => {
      await setTargets(adminToken, {
        utilisationTargetPercent: 85,
        productivityTargetPercent: 100,
      }).expect(200);
      const kept = await setTargets(ownerToken, {
        utilisationTargetPercent: 80,
      }).expect(200);
      expect(kept.body).toMatchObject({
        utilisationTargetPercent: '80.00',
        productivityTargetPercent: '100.00',
      });
      const read = await targets(salesToken).expect(200);
      expect(read.body.utilisationTargetPercent).toBe('80.00');
      await setTargets(salesToken, { utilisationTargetPercent: 10 }).expect(
        403,
      );
      const cleared = await setTargets(adminToken, {
        utilisationTargetPercent: null,
      }).expect(200);
      expect(cleared.body).toMatchObject({
        utilisationTargetPercent: null,
        productivityTargetPercent: '100.00',
      });
    });

    it('denies TECH for read and write', async () => {
      await targets(techToken).expect(403);
      await setTargets(techToken, { utilisationTargetPercent: 90 }).expect(403);
    });

    it('rejects out-of-range values with WORKSHOP_KPI_TARGET_INVALID', async () => {
      const { body } = await setTargets(adminToken, {
        utilisationTargetPercent: 500,
      }).expect(400);
      expect(body.code).toBe('WORKSHOP_KPI_TARGET_INVALID');
    });

    it('isolates unauthorized and foreign sites with WORKSHOP_KPI_TARGET_SITE_NOT_FOUND', async () => {
      for (const siteId of [unassignedSiteId, foreignSiteId]) {
        const read = await targets(adminToken, siteId).expect(404);
        expect(read.body.code).toBe('WORKSHOP_KPI_TARGET_SITE_NOT_FOUND');
        await setTargets(
          adminToken,
          { utilisationTargetPercent: 90 },
          siteId,
        ).expect(404);
      }
    });
  });
  describe('productive share and role history (AUT-3943)', () => {
    // A fully elapsed week (Monday..Friday) before today, so no run date changes the expectations.
    const DAY = 86_400_000;
    const todayUtc = Date.parse(new Date().toISOString().slice(0, 10));
    const monday =
      todayUtc - (((new Date(todayUtc).getUTCDay() + 6) % 7) + 14) * DAY;
    const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const week = { from: isoDay(monday), to: isoDay(monday + 4 * DAY) };
    const ids: Record<'mechanic' | 'apprentice' | 'manager', string> = {
      mechanic: '',
      apprentice: '',
      manager: '',
    };

    type Row = {
      mechanic_id: string;
      mechanic_apprentice: boolean;
      available_hours: string;
      clocked_hours: string;
      utilisation_percent: string | null;
    };

    const weekReport = async () =>
      (
        await request(app.getHttpServer())
          .get(MECHANICS_PATH)
          .query({ siteId: tenantSiteId, ...week, groupBy: 'mechanic' })
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200)
      ).body as { data: Row[]; totals: Row };
    const rowOf = (data: Row[], id: string) =>
      data.find((row) => row.mechanic_id === id);
    const productivity = (token: string, id: string) =>
      request(app.getHttpServer())
        .get(`/api/employees/${id}/productivity`)
        .set('Authorization', `Bearer ${token}`);
    const setProductivity = (token: string, id: string, body: object) =>
      request(app.getHttpServer())
        .put(`/api/employees/${id}/productivity`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    beforeAll(async () => {
      await runWithTenantContext(tenantId, async () => {
        const hiredOn = new Date(monday - 28 * DAY);
        for (const [key, role] of [
          ['mechanic', 'MECHANIC'],
          ['apprentice', 'APPRENTICE'],
          ['manager', 'WORKSHOP_MANAGER'],
        ] as const) {
          const employee = await seedTestEmployee(prisma, {
            tenantId,
            name: `KPI ${key}`,
            role,
            hiredOn,
          });
          ids[key] = employee.id;
        }
        await prisma.employeeWorkSchedule.updateMany({
          where: {
            tenant_id: tenantId,
            employee_id: { in: Object.values(ids) },
          },
          data: { site_id: tenantSiteId },
        });
        const customer = await prisma.customer.create({
          data: {
            tenant_id: tenantId,
            first_name: 'Kpi',
            last_name: 'History',
            address_street: 'Teststraße 1',
            address_zip: '1010',
            address_city: 'Wien',
            address_country: 'AT',
            email: `kpi-history-${tenantId}@test.local`,
            type: 'PRIVATE',
          },
        });
        const vehicle = await prisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: customer.id,
            make: 'VW',
            model: 'Golf',
            year: 2023,
            vin: `VIN-KPI-${Date.now()}`,
          },
        });
        const order = await prisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            order_number: `WO-KPI-${Date.now()}`,
            customer_id: customer.id,
            vehicle_id: vehicle.id,
            site_id: tenantSiteId,
            odometer: 1000,
            fuel_level: 50,
            status: 'IN_PROGRESS',
          },
        });
        const task = await prisma.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: order.id,
            title: 'Service',
            status: 'IN_PROGRESS',
          },
        });
        // 08:00-10:00 UTC on the Monday of the week, for each of the three.
        for (const employeeId of Object.values(ids)) {
          await prisma.laborEntry.create({
            data: {
              tenant_id: tenantId,
              workshop_task_id: task.id,
              employee_id: employeeId,
              started_at: new Date(monday + 8 * 3_600_000),
              ended_at: new Date(monday + 10 * 3_600_000),
            },
          });
        }
      });
    });

    it('shows apprentice and workshop manager time, counts the apprentice at 50 percent', async () => {
      const { data, totals } = await weekReport();
      const mechanic = rowOf(data, ids.mechanic)!;
      const apprentice = rowOf(data, ids.apprentice)!;
      const manager = rowOf(data, ids.manager)!;
      expect(Number(mechanic.available_hours)).toBeGreaterThan(0);
      expect(Number(apprentice.available_hours)).toBeCloseTo(
        Number(mechanic.available_hours) / 2,
        1,
      );
      expect(apprentice.mechanic_apprentice).toBe(true);
      expect(manager).toMatchObject({
        clocked_hours: '2.00',
        available_hours: '0.00',
        utilisation_percent: null,
      });
      expect(manager).toMatchObject({
        attended_hours: null,
        missing_attendance_days: null,
      });
      expect(totals.clocked_hours).toBe('6.00');
      // The manager's 2 h are in the sum but not in the utilisation.
      expect(Number(totals.utilisation_percent)).toBeCloseTo(
        (4 / Number(totals.available_hours)) * 100,
        1,
      );
    });

    it('keeps a closed week unchanged after a role change', async () => {
      const before = await weekReport();
      await request(app.getHttpServer())
        .patch(`/api/employees/${ids.mechanic}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'SERVICE_ADVISOR' })
        .expect(200);
      const after = await weekReport();
      expect(after.data).toEqual(before.data);
      expect(after.totals).toEqual(before.totals);
      const { body } = await productivity(adminToken, ids.mechanic).expect(200);
      expect(body.currentPercent).toBe(0);
      expect(body.entries[0]).toEqual({
        effectiveFrom: null,
        productivePercent: 100,
        role: 'MECHANIC',
      });
    });

    it('applies a manual share from its date on', async () => {
      const { body } = await setProductivity(adminToken, ids.manager, {
        effectiveFrom: week.from,
        productivePercent: 100,
      }).expect(200);
      expect(body.currentPercent).toBe(100);
      const { data } = await weekReport();
      expect(Number(rowOf(data, ids.manager)!.available_hours)).toBeGreaterThan(
        0,
      );
    });

    it('guards the setting by role and tenant and validates the share', async () => {
      await productivity(techToken, ids.mechanic).expect(403);
      await setProductivity(techToken, ids.mechanic, {
        effectiveFrom: week.from,
        productivePercent: 0,
      }).expect(403);
      await setProductivity(adminToken, ids.mechanic, {
        effectiveFrom: week.from,
        productivePercent: 101,
      }).expect(400);
      await setProductivity(adminToken, ids.mechanic, {
        effectiveFrom: 'x',
        productivePercent: 10,
      }).expect(400);
      const foreign = await runWithTenantContext(foreignTenantId, () =>
        seedTestEmployee(prisma, {
          tenantId: foreignTenantId,
          name: 'Foreign',
          role: 'MECHANIC',
        }),
      );
      await productivity(adminToken, foreign.id).expect(404);
      await setProductivity(adminToken, foreign.id, {
        effectiveFrom: week.from,
        productivePercent: 0,
      }).expect(404);
    });
  });
});
