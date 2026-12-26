import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { DashboardRealtimeService } from '../src/dashboard-realtime/dashboard-realtime.service.js';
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

const scheduleDays = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  isWorking: weekday <= 5,
  startTime: weekday <= 5 ? '07:30' : null,
  endTime: weekday <= 5 ? '17:00' : null,
  breakMinutes: 0,
}));

/** Today (UTC) for previews, which never persist a version. */
const previewDate = () => new Date().toISOString().slice(0, 10);

describe('HR Work Schedule API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let ownerToken: string;
  let adminToken: string;
  let salesToken: string;
  let techToken: string;
  let employeeId: string;
  let siteId: string;
  let unauthorizedSiteId: string;
  let foreignTenantId: string;
  let foreignSiteId: string;
  let foreignEmployeeId: string;
  let foreignScheduleId: string;
  let realtimeService: DashboardRealtimeService;
  let emitEntityUpdatedSpy: jest.SpyInstance;

  /** Days of the latest stored version: a later-dated version with the same weekly minutes needs no leave conversion. */
  async function latestStoredDays() {
    const response = await request(app.getHttpServer())
      .get(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const history = response.body.history as Array<{
      effectiveFrom: string;
      days: Array<{
        weekday: number;
        isWorking: boolean;
        startTime: string | null;
        endTime: string | null;
        breakMinutes: number;
      }>;
    }>;
    const latest = [...history].sort((a, b) =>
      b.effectiveFrom.localeCompare(a.effectiveFrom),
    )[0];
    return latest.days.map((day) => ({
      weekday: day.weekday,
      isWorking: day.isWorking,
      startTime: day.startTime,
      endTime: day.endTime,
      breakMinutes: day.breakMinutes,
    }));
  }

  // Far enough from today (30+ days) that the tenant timezone never changes the answer.
  function isoDaysFromNow(days: number): string {
    return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  }

  function workScheduleUrl(scheduleId?: string): string {
    return `/api/hr/employees/${employeeId}/work-schedule${scheduleId ? `/${scheduleId}` : ''}`;
  }

  async function createOwnerVersion(effectiveFrom: string) {
    // A version that has not started may not change the weekly minutes (its leave cannot be converted yet).
    const days =
      effectiveFrom > previewDate() ? await latestStoredDays() : scheduleDays;
    const response = await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ siteId, effectiveFrom, days })
      .expect(201);

    return response.body as { id: string };
  }

  beforeAll(async () => {
    app = await createE2eApp();

    prisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);
    realtimeService = app.get(DashboardRealtimeService);
    emitEntityUpdatedSpy = jest.spyOn(realtimeService, 'emitEntityUpdated');
    const tenant = await createTestTenant(prisma, 'hr-schedule');
    tenantId = tenant.tenantId;
    siteId = await runWithTenantContext(
      tenantId,
      async () =>
        (
          await prisma.site.findFirstOrThrow({
            where: { tenant_id: tenantId },
            select: { id: true },
          })
        ).id,
    );
    unauthorizedSiteId = await runWithTenantContext(tenantId, async () => {
      const mainSite = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId },
        select: { legal_entity_id: true },
      });
      const site = await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: mainSite.legal_entity_id,
          code: 'UNAUTHORIZED',
          name: 'Unauthorized site',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
        select: { id: true },
      });
      return site.id;
    });
    ownerToken = createTestAuthToken(authService, tenant);
    const foreignTenant = await createTestTenant(prisma, 'hr-schedule-foreign');
    foreignTenantId = foreignTenant.tenantId;
    foreignSiteId = await runWithTenantContext(
      foreignTenantId,
      async () =>
        (
          await prisma.site.findFirstOrThrow({
            where: { tenant_id: foreignTenantId },
            select: { id: true },
          })
        ).id,
    );

    await runWithTenantContext(tenantId, async () => {
      const salesFirebaseUid = `e2e-sales-schedule-${Date.now()}`;
      const salesUser = await prisma.user.create({
        data: {
          firebaseUid: salesFirebaseUid,
          email: `e2e-sales-schedule-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: salesUser.id,
        role: 'SALES',
      });
      salesToken = authService.createTestToken({
        sub: salesFirebaseUid,
        email: salesUser.email,
        tenantId,
        role: 'SALES',
      });

      const adminFirebaseUid = `e2e-admin-schedule-${Date.now()}`;
      const adminUser = await prisma.user.create({
        data: {
          firebaseUid: adminFirebaseUid,
          email: `e2e-admin-schedule-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: adminUser.id,
        role: 'ADMIN',
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: adminUser.id,
          site_id: siteId,
          is_active: true,
        },
      });
      adminToken = authService.createTestToken({
        sub: adminFirebaseUid,
        email: adminUser.email,
        tenantId,
        role: 'ADMIN',
      });

      const techFirebaseUid = `e2e-tech-schedule-${Date.now()}`;
      const techUser = await prisma.user.create({
        data: {
          firebaseUid: techFirebaseUid,
          email: `e2e-tech-schedule-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: techUser.id,
        role: 'TECH',
      });
      techToken = authService.createTestToken({
        sub: techFirebaseUid,
        email: techUser.email,
        tenantId,
        role: 'TECH',
      });

      const employee = await seedTestEmployee(prisma, {
        tenantId,
        name: 'Schedule Employee',
        role: 'SERVICE_ADVISOR',
        userId: salesUser.id,
        hiredOn: new Date('2026-01-01T00:00:00.000Z'),
      });
      employeeId = employee.id;
    });

    await runWithTenantContext(foreignTenantId, async () => {
      const foreignEmployee = await seedTestEmployee(prisma, {
        tenantId: foreignTenantId,
        name: 'Foreign Schedule Employee',
        role: 'SERVICE_ADVISOR',
        hiredOn: new Date('2026-01-01T00:00:00.000Z'),
      });
      foreignEmployeeId = foreignEmployee.id;
      const foreignSchedule = await prisma.employeeWorkSchedule.findFirst({
        where: {
          tenant_id: foreignTenantId,
          employee_id: foreignEmployeeId,
        },
      });
      if (!foreignSchedule) {
        throw new Error('Foreign schedule fixture was not created');
      }
      foreignScheduleId = foreignSchedule.id;
    });
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(prisma, tenantId);
    }
    if (foreignTenantId) {
      await cleanupTestTenantGraph(prisma, foreignTenantId);
    }
    await teardownTestApp(app);
  });

  it('returns current and historical schedule versions to OWNER, 403 to SALES (AUT-3057)', async () => {
    await request(app.getHttpServer())
      .get(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(403);

    const response = await request(app.getHttpServer())
      .get(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    expect(response.body.current.effectiveFrom).toBe('2026-01-01');
    expect(response.body.history).toHaveLength(1);
  });

  it('creates a new schedule version for OWNER', async () => {
    const response = await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ siteId, effectiveFrom: '2026-09-01', days: scheduleDays })
      .expect(201);

    expect(response.body.effectiveFrom).toBe('2026-09-01');
    expect(response.body.siteId).toBe(siteId);
    expect(response.body.days).toHaveLength(7);
  });

  it('rejects schedule assignments outside the caller authorized sites', async () => {
    await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId: unauthorizedSiteId,
        effectiveFrom: '2028-05-01',
        days: scheduleDays,
      })
      .expect(422);
  });

  it('rejects duplicate effectiveFrom for the employee', async () => {
    await createOwnerVersion('2026-09-15');
    const response = await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ siteId, effectiveFrom: '2026-09-15', days: scheduleDays })
      .expect(409);

    expect(response.body.message).toContain('effectiveFrom');
  });

  it('rejects schedule writes from SALES', async () => {
    await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ siteId, effectiveFrom: '2026-10-01', days: scheduleDays })
      .expect(403);
  });

  it('rejects the leave preview from SALES and TECH', async () => {
    for (const token of [salesToken, techToken]) {
      await request(app.getHttpServer())
        .post(`/api/hr/employees/${employeeId}/work-schedule/leave-preview`)
        .set('Authorization', `Bearer ${token}`)
        .send({ siteId, effectiveFrom: previewDate(), days: scheduleDays })
        .expect(403);
    }
  });

  it('returns the leave preview to OWNER and ADMIN', async () => {
    for (const token of [ownerToken, adminToken]) {
      const response = await request(app.getHttpServer())
        .post(`/api/hr/employees/${employeeId}/work-schedule/leave-preview`)
        .set('Authorization', `Bearer ${token}`)
        .send({ siteId, effectiveFrom: previewDate(), days: scheduleDays })
        .expect(200);

      expect(response.body).toEqual(
        expect.objectContaining({
          applies: expect.any(Boolean),
          blocked: expect.any(Boolean),
          remainingBeforeMinutes: expect.any(Number),
          remainingAfterMinutes: expect.any(Number),
        }),
      );
    }
  });

  it('refuses to change the weekly minutes of a planned version', async () => {
    const { id: scheduleId } = await createOwnerVersion(isoDaysFromNow(400));
    const shorter = scheduleDays.map((day) =>
      day.weekday === 1 ? { ...day, endTime: '12:00' } : day,
    );

    await request(app.getHttpServer())
      .patch(`/api/hr/employees/${employeeId}/work-schedule/${scheduleId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ days: shorter })
      .expect(400);
  });

  it('rejects schedule corrections from SALES', async () => {
    const { id: scheduleId } = await createOwnerVersion('2026-11-01');

    await request(app.getHttpServer())
      .patch(`/api/hr/employees/${employeeId}/work-schedule/${scheduleId}`)
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ days: scheduleDays })
      .expect(403);
  });

  it('requires exactly seven weekday rows', async () => {
    await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        effectiveFrom: '2026-10-01',
        days: scheduleDays.slice(0, 6),
      })
      .expect(400);
  });

  it('rejects more than seven weekday rows', async () => {
    await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        effectiveFrom: '2027-02-01',
        days: [...scheduleDays, { ...scheduleDays[0] }],
      })
      .expect(400);
  });

  it('patches times and keeps an unchanged effectiveFrom', async () => {
    const { id: scheduleId } = await createOwnerVersion('2027-01-01');

    const correctedDays = scheduleDays.map((day) =>
      day.weekday === 1
        ? { ...day, startTime: '08:00', endTime: '17:30' }
        : day,
    );
    const response = await request(app.getHttpServer())
      .patch(`/api/hr/employees/${employeeId}/work-schedule/${scheduleId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        effectiveFrom: '2027-01-01',
        days: correctedDays,
      })
      .expect(200);

    expect(response.body.effectiveFrom).toBe('2027-01-01');
    expect(response.body.days[0].startTime).toBe('08:00');
  });

  describe('AUT-3042 future versions', () => {
    it('lets a version start before a planned future version and deletes the typo', async () => {
      const typo = await createOwnerVersion(isoDaysFromNow(36_500));
      const earlier = await createOwnerVersion(isoDaysFromNow(60));

      await request(app.getHttpServer())
        .delete(workScheduleUrl(typo.id))
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(204);

      const response = await request(app.getHttpServer())
        .get(workScheduleUrl())
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      const ids = (response.body.history as Array<{ id: string }>).map(
        (version) => version.id,
      );
      expect(ids).toContain(earlier.id);
      expect(ids).not.toContain(typo.id);

      await request(app.getHttpServer())
        .delete(workScheduleUrl(earlier.id))
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(204);
    });

    it('names the version that blocks a date before the applying version', async () => {
      const current = await request(app.getHttpServer())
        .get(workScheduleUrl())
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      const response = await request(app.getHttpServer())
        .post(workScheduleUrl())
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          siteId,
          effectiveFrom: current.body.current.effectiveFrom,
          days: scheduleDays,
        })
        .expect(409);

      expect(response.body.code).toBe('HR_WORK_SCHEDULE_VERSION_CONFLICT');
      expect(response.body.conflictingEffectiveFrom).toBe(
        current.body.current.effectiveFrom,
      );
    });

    it('keeps a version that already applies', async () => {
      const current = await request(app.getHttpServer())
        .get(workScheduleUrl())
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);

      const response = await request(app.getHttpServer())
        .delete(workScheduleUrl(current.body.current.id))
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(409);

      expect(response.body.code).toBe('HR_WORK_SCHEDULE_VERSION_STARTED');
      await request(app.getHttpServer())
        .patch(workScheduleUrl(current.body.current.id))
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ effectiveFrom: isoDaysFromNow(90), days: scheduleDays })
        .expect(409);
    });

    it('moves a future version to a corrected date', async () => {
      const typo = await createOwnerVersion(isoDaysFromNow(36_500));
      const corrected = isoDaysFromNow(120);

      const response = await request(app.getHttpServer())
        .patch(workScheduleUrl(typo.id))
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ effectiveFrom: corrected, days: scheduleDays })
        .expect(200);

      expect(response.body.effectiveFrom).toBe(corrected);
      await request(app.getHttpServer())
        .delete(workScheduleUrl(typo.id))
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(204);
    });

    it('rejects deleting from SALES and for unknown or foreign versions', async () => {
      const future = await createOwnerVersion(isoDaysFromNow(200));

      await request(app.getHttpServer())
        .delete(workScheduleUrl(future.id))
        .set('Authorization', `Bearer ${salesToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .delete(
          `/api/hr/employees/${employeeId}/work-schedule/${foreignScheduleId}`,
        )
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .delete(workScheduleUrl(future.id))
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(204);
    });
  });

  it('rejects schedule reads from TECH', async () => {
    await request(app.getHttpServer())
      .get(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${techToken}`)
      .expect(403);
  });

  it('creates a new schedule version for ADMIN', async () => {
    const days = await latestStoredDays();
    const response = await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        siteId,
        effectiveFrom: '2028-01-01',
        days,
      })
      .expect(201);

    expect(response.body.effectiveFrom).toBe('2028-01-01');
    expect(response.body.days).toHaveLength(7);
  });

  it('rejects invalid HH:MM times', async () => {
    const invalidDays = scheduleDays.map((day) =>
      day.weekday === 1 ? { ...day, startTime: '25:00' } : day,
    );

    await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ siteId, effectiveFrom: '2028-02-01', days: invalidDays })
      .expect(400);
  });

  it('accepts omitted times on non-working days', async () => {
    const daysWithOmittedTimes = (await latestStoredDays()).map((day) => {
      if (day.isWorking) {
        return day;
      }
      const { startTime: _startTime, endTime: _endTime, ...rest } = day;
      return rest;
    });

    await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ siteId, effectiveFrom: '2028-03-01', days: daysWithOmittedTimes })
      .expect(201);
  });

  it('emits EMPLOYEE_WORK_SCHEDULE realtime events on POST and PATCH', async () => {
    emitEntityUpdatedSpy.mockClear();
    const days = await latestStoredDays();

    const createResponse = await request(app.getHttpServer())
      .post(`/api/hr/employees/${employeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId,
        effectiveFrom: '2028-04-01',
        days,
      })
      .expect(201);

    expect(emitEntityUpdatedSpy).toHaveBeenCalledWith(
      tenantId,
      expect.objectContaining({
        type: 'EMPLOYEE_WORK_SCHEDULE',
        action: 'CREATED',
        entityId: createResponse.body.id,
      }),
    );

    emitEntityUpdatedSpy.mockClear();

    await request(app.getHttpServer())
      .patch(
        `/api/hr/employees/${employeeId}/work-schedule/${createResponse.body.id}`,
      )
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ days: scheduleDays })
      .expect(200);

    expect(emitEntityUpdatedSpy).toHaveBeenCalledWith(
      tenantId,
      expect.objectContaining({
        type: 'EMPLOYEE_WORK_SCHEDULE',
        action: 'UPDATED',
        entityId: createResponse.body.id,
      }),
    );
  });

  it('keeps schedule reads and writes inside the authenticated tenant', async () => {
    await request(app.getHttpServer())
      .get(`/api/hr/employees/${foreignEmployeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/api/hr/employees/${foreignEmployeeId}/work-schedule`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        siteId: foreignSiteId,
        effectiveFrom: '2027-03-01',
        days: scheduleDays,
      })
      .expect(404);

    await request(app.getHttpServer())
      .patch(
        `/api/hr/employees/${foreignEmployeeId}/work-schedule/${foreignScheduleId}`,
      )
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ days: scheduleDays })
      .expect(404);
  });

  it('creates an employee at the chosen site and lists that home site (AUT-3063)', async () => {
    // The owner is a member of this second site; `unauthorizedSiteId` stays without membership.
    const graz = await runWithTenantContext(tenantId, async () => {
      const main = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, id: siteId },
        select: { legal_entity_id: true },
      });
      const owner = await prisma.siteMembership.findFirstOrThrow({
        where: { tenant_id: tenantId, site_id: siteId },
        orderBy: { createdAt: 'asc' },
        select: { user_id: true },
      });
      const site = await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: main.legal_entity_id,
          code: 'GRAZ',
          name: 'Graz',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
        select: { id: true },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: owner.user_id,
          site_id: site.id,
          is_active: true,
        },
      });
      return site;
    });
    const create = (chosen: string, name: string, token = ownerToken) =>
      request(app.getHttpServer())
        .post('/api/employees')
        .set('Authorization', `Bearer ${token}`)
        .send({ name, role: 'MECHANIC', siteId: chosen });

    await create(graz.id, 'Graz Mechanic').expect(201);
    await create(unauthorizedSiteId, 'No Membership').expect(422);
    await create(foreignSiteId, 'Foreign Site').expect(422);
    await create(graz.id, 'By Tech', techToken).expect(403);

    const list = await request(app.getHttpServer())
      .get('/api/employees?limit=100')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const rows = list.body.data as Array<{
      name: string;
      homeSiteId: string | null;
      homeSiteName: string | null;
    }>;
    expect(rows.find((row) => row.name === 'Graz Mechanic')).toMatchObject({
      homeSiteId: graz.id,
      homeSiteName: 'Graz',
    });
    expect(
      rows.filter((row) =>
        ['No Membership', 'Foreign Site', 'By Tech'].includes(row.name),
      ),
    ).toEqual([]);
  });
});
