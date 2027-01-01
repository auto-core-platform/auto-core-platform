import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import {
  parseLocalDate,
  zonedWallClockToUtc,
} from '../src/workshop/workshop-planner.time.js';
import { teardownTestApp } from './test-lifecycle.js';

function utcDateOnly(daysFromToday: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromToday);
  return d.toISOString().slice(0, 10);
}

describe('HR Attendance Clock & Management (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenantId: string;
  let fixtureTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let crossTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let techAuthToken: string;
  let unlinkedTechToken: string;
  let ownerAuthToken: string;
  let ownerUserId: string;
  let techEmployeeId: string;
  let otherEmployeeId: string;
  let crossTenantEmployeeId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    basePrisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);

    fixtureTenant = await createTestTenant(basePrisma, 'hr-attend');
    tenantId = fixtureTenant.tenantId;
    crossTenant = await createTestTenant(basePrisma, 'hr-attend-cross');

    await runWithTenantContext(crossTenant.tenantId, async () => {
      const crossTenantEmployee = await seedTestEmployee(basePrisma, {
        tenantId: crossTenant.tenantId,
        name: 'Cross Tenant Employee',
        role: 'SERVICE_ADVISOR',
      });
      crossTenantEmployeeId = crossTenantEmployee.id;
    });

    await runWithTenantContext(tenantId, async () => {
      // 1. Linked TECH user + employee
      const techFirebaseUid = `e2e-tech-hr-${Date.now()}`;
      const techUser = await basePrisma.user.create({
        data: {
          firebaseUid: techFirebaseUid,
          email: `e2e-tech-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: techUser.id,
        role: 'TECH',
      });
      techAuthToken = authService.createTestToken({
        sub: techFirebaseUid,
        email: techUser.email,
        tenantId,
        role: 'TECH',
      });
      const techEmployee = await seedTestEmployee(basePrisma, {
        tenantId,
        name: 'Tech Mechanic',
        role: 'MECHANIC',
        userId: techUser.id,
      });
      techEmployeeId = techEmployee.id;

      // 2. Unlinked TECH user (no Employee record)
      const unlinkedFirebaseUid = `e2e-unlinked-hr-${Date.now()}`;
      const unlinkedUser = await basePrisma.user.create({
        data: {
          firebaseUid: unlinkedFirebaseUid,
          email: `e2e-unlinked-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: unlinkedUser.id,
        role: 'TECH',
      });
      unlinkedTechToken = authService.createTestToken({
        sub: unlinkedFirebaseUid,
        email: unlinkedUser.email,
        tenantId,
        role: 'TECH',
      });

      // 3. OWNER user + employee
      const ownerFirebaseUid = `e2e-owner-hr-${Date.now()}`;
      const ownerUser = await basePrisma.user.create({
        data: {
          firebaseUid: ownerFirebaseUid,
          email: `e2e-owner-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: ownerUser.id,
        role: 'OWNER',
      });
      ownerUserId = ownerFirebaseUid;
      ownerAuthToken = authService.createTestToken({
        sub: ownerFirebaseUid,
        email: ownerUser.email,
        tenantId,
        role: 'OWNER',
      });

      // 4. Another employee for manager punch tests
      const otherEmployee = await seedTestEmployee(basePrisma, {
        tenantId,
        name: 'Desk Employee',
        role: 'SERVICE_ADVISOR',
      });
      otherEmployeeId = otherEmployee.id;
    });
  });

  afterAll(async () => {
    if (fixtureTenant) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    if (crossTenant) {
      await cleanupTestTenantGraph(basePrisma, crossTenant.tenantId);
    }
    await teardownTestApp(app);
  });

  describe('Self Attendance Punching (/api/hr/me/clock)', () => {
    it('initial state is CLOCKED_OUT for linked employee', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/hr/me/clock')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);

      expect(res.body.state).toBe('CLOCKED_OUT');
      expect(res.body.lastEvent).toBeNull();
      expect(Array.isArray(res.body.todayEvents)).toBe(true);
    });

    it('rejects PAUSE while CLOCKED_OUT with 409 Conflict', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/clock')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({ type: 'PAUSE' })
        .expect(409);

      expect(res.body.code).toBe('HR_ATTENDANCE_INVALID_TRANSITION');
      expect(res.body.currentState).toBe('CLOCKED_OUT');
      expect(typeof res.body.employeeName).toBe('string');
    });

    it('successfully punches CLOCK_IN and transitions to CLOCKED_IN', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/clock')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({ type: 'CLOCK_IN', note: 'Morning shift' })
        .expect(201);

      expect(res.body.state).toBe('CLOCKED_IN');
      expect(res.body.event.type).toBe('CLOCK_IN');
      expect(res.body.event.source).toBe('SELF');
      expect(res.body.event.employeeId).toBe(techEmployeeId);
      expect(res.body.event.note).toBe('Morning shift');
    });

    it('rejects second CLOCK_IN while CLOCKED_IN with 409 Conflict', async () => {
      await request(app.getHttpServer())
        .post('/api/hr/me/clock')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({ type: 'CLOCK_IN' })
        .expect(409);
    });

    it('punches PAUSE and transitions to PAUSED', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/clock')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({ type: 'PAUSE', note: 'Coffee' })
        .expect(201);

      expect(res.body.state).toBe('PAUSED');
      expect(res.body.event.type).toBe('PAUSE');
    });

    it('resumes from PAUSED with CLOCK_IN', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/clock')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({ type: 'CLOCK_IN' })
        .expect(201);

      expect(res.body.state).toBe('CLOCKED_IN');
    });

    it('punches DOCTOR and transitions to AT_DOCTOR', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/clock')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({ type: 'DOCTOR' })
        .expect(201);

      expect(res.body.state).toBe('AT_DOCTOR');
    });

    it('punches CLOCK_OUT and transitions to CLOCKED_OUT', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/clock')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({ type: 'CLOCK_OUT' })
        .expect(201);

      expect(res.body.state).toBe('CLOCKED_OUT');
    });

    it('unlinked user receives 403 Forbidden', async () => {
      await request(app.getHttpServer())
        .get('/api/hr/me/clock')
        .set('Authorization', `Bearer ${unlinkedTechToken}`)
        .expect(403);
    });
  });

  describe('Manager Attendance (/api/hr/attendance)', () => {
    it('TECH receives 403 on GET /api/hr/attendance', async () => {
      await request(app.getHttpServer())
        .get('/api/hr/attendance?from=2026-08-01&to=2026-08-22')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(403);
    });

    it('TECH receives 403 on GET /api/hr/attendance/:employeeId/clock', async () => {
      await request(app.getHttpServer())
        .get(`/api/hr/attendance/${otherEmployeeId}/clock`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(403);
    });

    it('TECH receives 403 on POST /api/hr/attendance', async () => {
      await request(app.getHttpServer())
        .post('/api/hr/attendance')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({
          employeeId: otherEmployeeId,
          type: 'CLOCK_IN',
          occurredAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        })
        .expect(403);
    });

    it('TECH receives 403 on GET /api/hr/attendance/summary', async () => {
      await request(app.getHttpServer())
        .get(
          `/api/hr/attendance/summary?employeeId=${otherEmployeeId}&day=${utcDateOnly(-30)}`,
        )
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(403);
    });

    it('OWNER gets work 9:10 h and break 0:30 h for a past day from the database', async () => {
      // 07:20-12:00 and 12:30-17:00 (Vienna winter time) on a past day derived from today; the offsets
      // keep every event inside that Vienna day in summer and winter.
      const summaryDay = utcDateOnly(-30);
      const at = (hhmm: string) => new Date(`${summaryDay}T${hhmm}:00Z`);
      const summaryEmployeeId = await runWithTenantContext(
        tenantId,
        async () => {
          const employee = await seedTestEmployee(basePrisma, {
            tenantId,
            name: 'Summary Employee',
            role: 'MECHANIC',
          });
          await basePrisma.attendanceEvent.createMany({
            data: [
              ['CLOCK_IN', '06:20'],
              ['PAUSE', '11:00'],
              ['CLOCK_IN', '11:30'],
              ['CLOCK_OUT', '16:00'],
            ].map(([type, time]) => ({
              tenant_id: tenantId,
              employee_id: employee.id,
              type: type as 'CLOCK_IN' | 'PAUSE' | 'CLOCK_OUT',
              source: 'MANAGER' as const,
              occurred_at: at(time),
            })),
          });
          return employee.id;
        },
      );

      const res = await request(app.getHttpServer())
        .get(
          `/api/hr/attendance/summary?employeeId=${summaryEmployeeId}&day=${summaryDay}`,
        )
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);

      expect(res.body).toEqual({
        workMinutes: 550,
        pauseMinutes: 30,
        doctorMinutes: 0,
        runningSince: null,
        breakMissing: false,
        leaveDayPart: null,
        leaveConflict: false,
      });
    });

    it('TECH receives 403 on GET /api/hr/attendance/calendar (AUT-3015)', async () => {
      await request(app.getHttpServer())
        .get(
          `/api/hr/attendance/calendar?from=${utcDateOnly(-30)}&to=${utcDateOnly(-1)}`,
        )
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(403);
    });

    it('OWNER gets absences, holidays and night minutes of the own tenant only (AUT-3015)', async () => {
      // A Monday and Tuesday at least 60 days back: the clocks never change on these days.
      const back = new Date(`${utcDateOnly(-60)}T00:00:00Z`).getUTCDay();
      const monday = -60 - ((back + 6) % 7);
      const holidayDay = utcDateOnly(monday);
      const sickDay = utcDateOnly(monday + 1);
      const viennaAt = (day: string, hour: number) => {
        const { year, month, day: date } = parseLocalDate(day);
        return zonedWallClockToUtc('Europe/Vienna', year, month, date, hour, 0);
      };
      const employeeId = await runWithTenantContext(tenantId, async () => {
        const employee = await seedTestEmployee(basePrisma, {
          tenantId,
          name: 'Calendar Employee',
          role: 'MECHANIC',
        });
        const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
        await basePrisma.workshopHoliday.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            name: 'Mariä Empfängnis',
            observed_on: new Date(`${holidayDay}T00:00:00Z`),
          },
        });
        await basePrisma.leaveRequest.create({
          data: {
            tenant_id: tenantId,
            employee_id: employee.id,
            start_on: new Date(`${sickDay}T00:00:00Z`),
            end_on: new Date(`${sickDay}T00:00:00Z`),
            leave_type: 'SICK',
            minutes_charged: 462,
            note: 'Diagnose',
          },
        });
        await basePrisma.attendanceEvent.createMany({
          data: [
            { type: 'CLOCK_IN' as const, at: viennaAt(holidayDay, 22) },
            { type: 'CLOCK_OUT' as const, at: viennaAt(sickDay, 7) },
          ].map(({ type, at }) => ({
            tenant_id: tenantId,
            employee_id: employee.id,
            type,
            source: 'MANAGER' as const,
            occurred_at: at,
          })),
        });
        return employee.id;
      });
      const get = (path: string) =>
        request(app.getHttpServer())
          .get(`/api/hr/attendance/${path}?from=${holidayDay}&to=${sickDay}`)
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);

      const calendar = (await get('calendar')).body as Array<{
        employeeId: string;
        day: string;
        absences: unknown[];
        holidayName: string | null;
      }>;
      const own = calendar.filter((row) => row.employeeId === employeeId);
      expect(own).toMatchObject([
        { day: holidayDay, holidayName: 'Mariä Empfängnis', absences: [] },
        { day: sickDay, absences: [{ type: 'SICK', minutes: 462 }] },
      ]);
      expect(JSON.stringify(calendar)).not.toContain('Diagnose');
      expect(calendar.map((row) => row.employeeId)).not.toContain(
        crossTenantEmployeeId,
      );

      const totals = (await get('day-totals')).body as Array<{
        employeeId: string;
      }>;
      expect(totals.filter((row) => row.employeeId === employeeId)).toEqual([
        expect.objectContaining({ day: holidayDay, nightMinutes: 120 }),
        expect.objectContaining({ day: sickDay, nightMinutes: 360 }),
      ]);
    });

    it.each(['TIME_OFF_IN_LIEU', 'SICK'] as const)(
      'work on a %s day is a conflict and clocking in stays allowed',
      async (leaveType) => {
        const day = utcDateOnly(-30);
        const employeeId = await runWithTenantContext(tenantId, async () => {
          const employee = await seedTestEmployee(basePrisma, {
            tenantId,
            name: `Absent ${leaveType}`,
            role: 'MECHANIC',
          });
          await basePrisma.leaveRequest.create({
            data: {
              tenant_id: tenantId,
              employee_id: employee.id,
              start_on: new Date(`${day}T00:00:00Z`),
              end_on: new Date(`${day}T00:00:00Z`),
              leave_type: leaveType,
              minutes_charged: 480,
            },
          });
          return employee.id;
        });
        const punch = (type: string, time: string) =>
          request(app.getHttpServer())
            .post('/api/hr/attendance')
            .set('Authorization', `Bearer ${ownerAuthToken}`)
            .send({
              employeeId,
              type,
              occurredAt: `${day}T${time}:00Z`,
              note: 'Nachtrag',
            })
            .expect(201);
        await punch('CLOCK_IN', '07:00');
        await punch('CLOCK_OUT', '15:00');

        const res = await request(app.getHttpServer())
          .get(`/api/hr/attendance/summary?employeeId=${employeeId}&day=${day}`)
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);

        expect(res.body).toMatchObject({
          workMinutes: 480,
          leaveDayPart: 'FULL',
          leaveConflict: true,
        });
      },
    );

    it('OWNER can read the current clock state for an active employee', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/hr/attendance/${otherEmployeeId}/clock`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);

      expect(res.body.state).toBe('CLOCKED_OUT');
      expect(res.body.lastEvent).toBeNull();
      expect(res.body.todayEvents).toEqual([]);
    });

    it('OWNER receives 404 for an active employee in another tenant', async () => {
      await request(app.getHttpServer())
        .get(`/api/hr/attendance/${crossTenantEmployeeId}/clock`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(404);
    });

    it('OWNER can punch attendance for other employee', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/attendance')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: otherEmployeeId,
          type: 'CLOCK_IN',
          note: 'Manager clock-in',
        })
        .expect(201);

      expect(res.body.state).toBe('CLOCKED_IN');
      expect(res.body.event.source).toBe('MANAGER');
      expect(res.body.event.employeeId).toBe(otherEmployeeId);

      const audit = await runWithTenantContext(tenantId, () =>
        basePrisma.auditLog.findMany({
          where: {
            tenant_id: tenantId,
            entity_type: 'AttendanceEvent',
            entity_id: res.body.event.id,
          },
        }),
      );
      expect(audit).toHaveLength(1);
      expect(audit[0].actor_user_id).toBe(ownerUserId);
      expect(audit[0].source).toBe('ATTENDANCE_MANAGER_PUNCH');
    });

    it('rejects manager punch with occurredAt before previous event with 409', async () => {
      await request(app.getHttpServer())
        .post('/api/hr/attendance')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: otherEmployeeId,
          type: 'CLOCK_OUT',
          occurredAt: '2020-01-01T00:00:00Z',
          note: 'Too early',
        })
        .expect(409)
        .expect((res) => {
          expect(res.body.code).toBe('ATTENDANCE_SEQUENCE_INVALID');
        });
    });

    it('rejects a manual time without a note with ATTENDANCE_NOTE_REQUIRED', async () => {
      await request(app.getHttpServer())
        .post('/api/hr/attendance')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: otherEmployeeId,
          type: 'CLOCK_OUT',
          occurredAt: new Date(0).toISOString(),
          note: '   ',
        })
        .expect(400)
        .expect((res) => {
          expect(res.body.code).toBe('ATTENDANCE_NOTE_REQUIRED');
        });
    });

    it('rejects manager punch with occurredAt in the future with 400 and leaves the clock unchanged', async () => {
      const before = await request(app.getHttpServer())
        .get(`/api/hr/attendance/${otherEmployeeId}/clock`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);

      const res = await request(app.getHttpServer())
        .post('/api/hr/attendance')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: otherEmployeeId,
          type: 'CLOCK_OUT',
          occurredAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        })
        .expect(400);
      expect(res.body.code).toBe('HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE');

      const after = await request(app.getHttpServer())
        .get(`/api/hr/attendance/${otherEmployeeId}/clock`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      expect(after.body).toEqual(before.body);
    });

    it('OWNER can query attendance within 31 days', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/hr/attendance?from=${utcDateOnly(-1)}&to=${utcDateOnly(1)}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBeGreaterThanOrEqual(1);
    });

    it('rejects query exceeding 31 days with 400 Bad Request', async () => {
      await request(app.getHttpServer())
        .get('/api/hr/attendance?from=2026-07-01&to=2026-08-22')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(400);
    });

    it('rejects query with invalid date format (datetime instead of YYYY-MM-DD) with 400', async () => {
      await request(app.getHttpServer())
        .get('/api/hr/attendance?from=2026-08-01T00:00:00Z&to=2026-08-22')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(400);
    });
  });
  describe('Shifts over midnight and shift length (AUT-2589)', () => {
    // Past fixture days derived from today; shifts are cut at Vienna midnight, so the split is derived from its UTC offset.
    const D1 = utcDateOnly(-40);
    const D2 = utcDateOnly(-39);
    const viennaOffsetMinutes = (day: string) => {
      const part = new Intl.DateTimeFormat('en', {
        timeZone: 'Europe/Vienna',
        timeZoneName: 'longOffset',
      })
        .formatToParts(new Date(`${day}T12:00:00Z`))
        .find((p) => p.type === 'timeZoneName')?.value;
      return part === 'GMT+02:00' ? 120 : 60;
    };
    const post = (body: object) =>
      request(app.getHttpServer())
        .post('/api/hr/attendance')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send(body);
    const summary = (employeeId: string, day: string) =>
      request(app.getHttpServer())
        .get(`/api/hr/attendance/summary?employeeId=${employeeId}&day=${day}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
    const newEmployee = (name: string) =>
      runWithTenantContext(tenantId, async () => {
        const employee = await seedTestEmployee(basePrisma, {
          tenantId,
          name,
          role: 'MECHANIC',
        });
        return employee.id;
      });
    const clockIn = (employeeId: string, occurredAt: string) =>
      post({
        employeeId,
        type: 'CLOCK_IN',
        occurredAt,
        note: 'Nachtrag',
      }).expect(201);
    const clockOut = (employeeId: string, occurredAt: string) =>
      post({ employeeId, type: 'CLOCK_OUT', occurredAt, note: 'Nachtrag' });

    it('splits a shift over Vienna midnight into the part before and after it', async () => {
      const employeeId = await newEmployee('Night Split');
      // Kommen 150 min before the second Vienna midnight ends the first day; Gehen 02:00 Vienna.
      const offset = viennaOffsetMinutes(D2);
      const midnight = Date.parse(`${D2}T00:00:00Z`) - offset * 60_000;
      await clockIn(employeeId, new Date(midnight - 30 * 60_000).toISOString());
      await clockOut(
        employeeId,
        new Date(midnight + 120 * 60_000).toISOString(),
      ).expect(201);

      expect((await summary(employeeId, D1)).body.workMinutes).toBe(30);
      expect((await summary(employeeId, D2)).body.workMinutes).toBe(120);
    });

    it.each([
      ['27 h', `${D2}T09:00:00.000Z`],
      ['24 h + 1 min', `${D2}T06:01:00.000Z`],
    ])(
      'rejects a %s shift with ATTENDANCE_SHIFT_TOO_LONG and saves nothing',
      async (_label, out) => {
        const employeeId = await newEmployee(`Too Long ${_label}`);
        await clockIn(employeeId, `${D1}T06:00:00.000Z`);

        const res = await clockOut(employeeId, out).expect(400);

        expect(res.body.code).toBe('ATTENDANCE_SHIFT_TOO_LONG');
        expect(res.body.field).toBe('occurredAt');
        const stored = await runWithTenantContext(tenantId, () =>
          basePrisma.attendanceEvent.count({
            where: { tenant_id: tenantId, employee_id: employeeId },
          }),
        );
        expect(stored).toBe(1);
      },
    );

    it('still saves an earlier entry next to an already stored 27 h shift', async () => {
      const employeeId = await newEmployee('Old Long Shift');
      await runWithTenantContext(tenantId, () =>
        basePrisma.attendanceEvent.createMany({
          data: [
            ['CLOCK_IN', `${utcDateOnly(-50)}T06:00:00.000Z`],
            ['CLOCK_IN', `${utcDateOnly(-45)}T06:00:00.000Z`],
            ['CLOCK_OUT', `${utcDateOnly(-44)}T09:00:00.000Z`],
          ].map(([type, at]) => ({
            tenant_id: tenantId,
            employee_id: employeeId,
            type: type as 'CLOCK_IN' | 'CLOCK_OUT',
            source: 'MANAGER' as const,
            occurred_at: new Date(at),
          })),
        }),
      );

      // The missing Gehen of an earlier day, next to the stored 27 h shift.
      await clockOut(employeeId, `${utcDateOnly(-50)}T14:00:00.000Z`).expect(
        201,
      );
    });

    it.each([
      ['12 h + 1 min', `${D1}T18:01:00.000Z`, true],
      ['24 h', `${D2}T06:00:00.000Z`, true],
      ['10 h', `${D1}T16:00:00.000Z`, false],
    ])(
      'saves a %s shift with 201 and needsReview %s',
      async (_label, out, flagged) => {
        const employeeId = await newEmployee(`Review ${_label}`);
        await clockIn(employeeId, `${D1}T06:00:00.000Z`);

        const res = await clockOut(employeeId, out).expect(201);

        expect(res.body.event.needsReview).toBe(flagged);
        const list = await request(app.getHttpServer())
          .get(
            `/api/hr/attendance?from=${D1}&to=${D2}&employeeId=${employeeId}`,
          )
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);
        expect(
          list.body.map((e: { needsReview: boolean }) => e.needsReview),
        ).toEqual([flagged, flagged]);
      },
    );
  });

  describe('Attendance corrections (AUT-1377)', () => {
    const day = (offset: number, hhmm: string) => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + offset);
      return `${d.toISOString().slice(0, 10)}T${hhmm}:00.000Z`;
    };
    let employeeId: string;
    let crossTenantEventId: string;
    let autoCloseId: string;
    let clockInId: string;

    const listDay = (offset: number) => {
      const date = day(offset, '00:00').slice(0, 10);
      return request(app.getHttpServer())
        .get(
          `/api/hr/attendance?from=${date}&to=${date}&employeeId=${employeeId}`,
        )
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
    };

    const post = (token: string, path: string, body: object) =>
      request(app.getHttpServer())
        .post(path)
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    beforeAll(async () => {
      await runWithTenantContext(tenantId, async () => {
        const employee = await seedTestEmployee(basePrisma, {
          tenantId,
          name: 'Correction Employee',
          role: 'MECHANIC',
        });
        employeeId = employee.id;
      });
      const crossEvent = await runWithTenantContext(crossTenant.tenantId, () =>
        basePrisma.attendanceEvent.create({
          data: {
            tenant_id: crossTenant.tenantId,
            employee_id: crossTenantEmployeeId,
            type: 'CLOCK_IN',
            source: 'MANAGER',
            occurred_at: new Date(day(-10, '07:00')),
          },
        }),
      );
      crossTenantEventId = crossEvent.id;
    });

    it('lets OWNER add a CLOCK_IN and a CLOCK_OUT of an earlier day with time and note', async () => {
      await post(ownerAuthToken, '/api/hr/attendance', {
        employeeId,
        type: 'CLOCK_IN',
        occurredAt: day(-3, '07:30'),
        note: 'Nachtrag Montag',
      }).expect(201);
      const out = await post(ownerAuthToken, '/api/hr/attendance', {
        employeeId,
        type: 'CLOCK_OUT',
        occurredAt: day(-3, '16:00'),
        note: 'Nachtrag Montag',
      }).expect(201);
      expect(out.body.state).toBe('CLOCKED_OUT');
    });

    it('accepts a PAUSE between two existing events of the day', async () => {
      const res = await post(ownerAuthToken, '/api/hr/attendance', {
        employeeId,
        type: 'PAUSE',
        occurredAt: day(-3, '12:00'),
        note: 'Pause nachgetragen',
      }).expect(201);
      expect(res.body.event.type).toBe('PAUSE');
      // PAUSE then CLOCK_OUT: still a valid run, and the employee stays clocked out
      expect(res.body.state).toBe('CLOCKED_OUT');
    });

    describe('AUT-2689 a past day ends with Gehen', () => {
      const seed = async (name: string) => {
        const id = await runWithTenantContext(tenantId, async () => {
          const e = await seedTestEmployee(basePrisma, {
            tenantId,
            name,
            role: 'MECHANIC',
          });
          return e.id;
        });
        const punch = (type: string, occurredAt: string) =>
          post(ownerAuthToken, '/api/hr/attendance', {
            employeeId: id,
            type,
            occurredAt,
            note: 'Nachtrag',
          });
        return { id, punch };
      };
      const expectNotClosed = (res: { status: number; body: any }) => {
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('ATTENDANCE_DAY_NOT_CLOSED');
      };

      it('WHEN a past Gehen is corrected to Pause THEN 409 ATTENDANCE_DAY_NOT_CLOSED and nothing is written', async () => {
        const { id, punch } = await seed('Open Pause');
        await punch('CLOCK_IN', day(-5, '07:00')).expect(201);
        const out = await punch('CLOCK_OUT', day(-5, '15:00')).expect(201);
        expectNotClosed(
          await post(
            ownerAuthToken,
            `/api/hr/attendance/${out.body.event.id}/correct`,
            { type: 'PAUSE', reason: 'Pause statt Gehen' },
          ),
        );
        const listed = await request(app.getHttpServer())
          .get(
            `/api/hr/attendance?from=${day(-5, '00:00').slice(0, 10)}&to=${day(-5, '00:00').slice(0, 10)}&employeeId=${id}`,
          )
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);
        expect(listed.body.some((e: { voided: boolean }) => e.voided)).toBe(
          false,
        );
      });

      it('WHEN a past Gehen is corrected to Pause while a later Kommen exists THEN 409 and nothing is written', async () => {
        const { id, punch } = await seed('Open Pause Later');
        await punch('CLOCK_IN', day(-5, '07:00')).expect(201);
        const out = await punch('CLOCK_OUT', day(-5, '15:00')).expect(201);
        await punch('CLOCK_IN', day(-4, '07:00')).expect(201);
        expectNotClosed(
          await post(
            ownerAuthToken,
            `/api/hr/attendance/${out.body.event.id}/correct`,
            { type: 'PAUSE', reason: 'Pause statt Gehen' },
          ),
        );
        const listed = await request(app.getHttpServer())
          .get(
            `/api/hr/attendance?from=${day(-5, '00:00').slice(0, 10)}&to=${day(-4, '00:00').slice(0, 10)}&employeeId=${id}`,
          )
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);
        expect(listed.body.some((e: { voided: boolean }) => e.voided)).toBe(
          false,
        );
      });

      it("WHEN today's Gehen is corrected to Pause THEN it is allowed", async () => {
        const { punch } = await seed('Today Gehen Pause');
        // Both entries must lie on today's Vienna day, also in the first minutes after midnight.
        const now = Date.now();
        const [hour, minute, second] = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Vienna',
          hourCycle: 'h23',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
          .format(now)
          .split(':')
          .map(Number);
        const sinceMidnight =
          (hour * 3600 + minute * 60 + second) * 1000 + (now % 1000);
        const span = Math.min(180_000, sinceMidnight);
        await punch('CLOCK_IN', new Date(now - span).toISOString()).expect(201);
        const out = await punch(
          'CLOCK_OUT',
          new Date(now - Math.floor(span / 2)).toISOString(),
        ).expect(201);
        const res = await post(
          ownerAuthToken,
          `/api/hr/attendance/${out.body.event.id}/correct`,
          { type: 'PAUSE', reason: 'Pause statt Gehen' },
        ).expect(200);
        expect(res.body.state).toBe('PAUSED');
      });

      it('WHEN a past Gehen is cancelled and the day ends open THEN 409 ATTENDANCE_DAY_NOT_CLOSED', async () => {
        const { id, punch } = await seed('Open Cancel');
        await punch('CLOCK_IN', day(-5, '07:00')).expect(201);
        const out = await punch('CLOCK_OUT', day(-5, '15:00')).expect(201);
        expectNotClosed(
          await post(
            ownerAuthToken,
            `/api/hr/attendance/${out.body.event.id}/cancel`,
            { reason: 'Falsch' },
          ),
        );
        const listed = await request(app.getHttpServer())
          .get(
            `/api/hr/attendance?from=${day(-5, '00:00').slice(0, 10)}&to=${day(-5, '00:00').slice(0, 10)}&employeeId=${id}`,
          )
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);
        expect(listed.body.some((e: { voided: boolean }) => e.voided)).toBe(
          false,
        );
      });

      it('WHEN a correction keeps the past day closed with Gehen THEN 200', async () => {
        const { punch } = await seed('Closed Correct');
        await punch('CLOCK_IN', day(-5, '07:00')).expect(201);
        const out = await punch('CLOCK_OUT', day(-5, '15:00')).expect(201);
        const res = await post(
          ownerAuthToken,
          `/api/hr/attendance/${out.body.event.id}/correct`,
          { occurredAt: day(-5, '16:00'), reason: 'Später gegangen' },
        ).expect(200);
        expect(res.body.state).toBe('CLOCKED_OUT');
      });

      it('WHEN a Pause is recorded in a running shift today THEN it is allowed and the shift is never rejected', async () => {
        const { punch } = await seed('Running Today');
        const now = Date.now();
        await punch('CLOCK_IN', new Date(now - 120_000).toISOString()).expect(
          201,
        );
        const res = await punch(
          'PAUSE',
          new Date(now - 60_000).toISOString(),
        ).expect(201);
        expect(res.body.state).toBe('PAUSED');
      });
    });

    it('corrects an auto-closed shift end although the employee is clocked in the next day', async () => {
      const clockIn = await post(ownerAuthToken, '/api/hr/attendance', {
        employeeId,
        type: 'CLOCK_IN',
        occurredAt: day(-2, '07:30'),
        note: 'Kommen',
      }).expect(201);
      clockInId = clockIn.body.event.id;
      const auto = await runWithTenantContext(tenantId, () =>
        basePrisma.attendanceEvent.create({
          data: {
            tenant_id: tenantId,
            employee_id: employeeId,
            type: 'CLOCK_OUT',
            source: 'AUTO_SHIFT_CLOSE',
            occurred_at: new Date(day(-2, '20:30')),
          },
        }),
      );
      autoCloseId = auto.id;
      await post(ownerAuthToken, '/api/hr/attendance', {
        employeeId,
        type: 'CLOCK_IN',
        occurredAt: day(-1, '05:00'),
        note: 'Kommen',
      }).expect(201);

      const listed = await listDay(-2);
      const flagged = listed.body.find(
        (e: { id: string }) => e.id === autoCloseId,
      );
      expect(flagged.needsReview).toBe(true);

      const res = await post(
        ownerAuthToken,
        `/api/hr/attendance/${autoCloseId}/correct`,
        { occurredAt: day(-2, '16:30'), reason: 'Gegangen um 16:30' },
      ).expect(200);
      expect(res.body.event.source).toBe('CORRECTION');
      expect(res.body.event.correctsEventId).toBe(autoCloseId);
      expect(res.body.state).toBe('CLOCKED_IN');

      const after = await listDay(-2);
      const original = after.body.find(
        (e: { id: string }) => e.id === autoCloseId,
      );
      expect(original.voided).toBe(true);
      expect(original.voidReason).toBe('Gegangen um 16:30');
      expect(original.needsReview).toBe(false);
      expect(
        after.body.some((e: { source: string }) => e.source === 'CORRECTION'),
      ).toBe(true);
    });

    it('AUT-3012 confirms a flagged shift: off the list, punches unchanged, audited, team roles and own tenant only', async () => {
      const shift = await runWithTenantContext(tenantId, () =>
        Promise.all(
          (
            [
              ['CLOCK_IN', day(-12, '05:00'), 'MANAGER'],
              ['CLOCK_OUT', day(-12, '19:00'), 'AUTO_SHIFT_CLOSE'],
            ] as const
          ).map(([type, at, source]) =>
            basePrisma.attendanceEvent.create({
              data: {
                tenant_id: tenantId,
                employee_id: employeeId,
                type,
                source,
                occurred_at: new Date(at),
              },
            }),
          ),
        ),
      );
      const [start, end] = shift;
      const url = `/api/hr/attendance/${end.id}/confirm-review`;
      const flags = async () =>
        (await listDay(-12)).body.map(
          (e: { needsReview: boolean }) => e.needsReview,
        );
      expect(await flags()).toEqual([true, true]);

      await post(techAuthToken, url, {}).expect(403);
      await post(
        ownerAuthToken,
        `/api/hr/attendance/${crossTenantEventId}/confirm-review`,
        {},
      ).expect(404);
      expect(await flags()).toEqual([true, true]);

      await post(ownerAuthToken, url, {}).expect(200);
      expect(await flags()).toEqual([false, false]);

      const stored = await runWithTenantContext(tenantId, () =>
        basePrisma.attendanceEvent.findMany({
          where: { tenant_id: tenantId, id: { in: [start.id, end.id] } },
          orderBy: { occurred_at: 'asc' },
        }),
      );
      expect(stored).toEqual(
        shift.map((e) => ({
          ...e,
          review_confirmed_at: expect.any(Date),
          review_confirmed_by_user_id: expect.any(String),
        })),
      );
      const audits = await runWithTenantContext(tenantId, () =>
        basePrisma.auditLog.findMany({
          where: {
            tenant_id: tenantId,
            source: 'ATTENDANCE_REVIEW_CONFIRM',
            entity_id: { in: [start.id, end.id] },
          },
        }),
      );
      expect(audits).toHaveLength(2);
      expect(audits.every((a) => a.actor_user_id && a.occurred_at)).toBe(true);
    });

    it('rejects an invalid correction with ATTENDANCE_SEQUENCE_INVALID', async () => {
      await post(ownerAuthToken, `/api/hr/attendance/${clockInId}/correct`, {
        occurredAt: day(-4, '07:30'),
        type: 'CLOCK_OUT',
        reason: 'unsinnig',
      })
        .expect(409)
        .expect((res) => {
          expect(res.body.code).toBe('ATTENDANCE_SEQUENCE_INVALID');
        });
    });

    it('rejects a correction with occurredAt in the future and writes no row', async () => {
      const clock = () =>
        request(app.getHttpServer())
          .get(`/api/hr/attendance/${employeeId}/clock`)
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);
      const before = {
        clock: (await clock()).body,
        dayOfOriginal: (await listDay(-2)).body,
        dayOfFuture: (await listDay(1)).body,
      };
      await post(ownerAuthToken, `/api/hr/attendance/${clockInId}/correct`, {
        occurredAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        type: 'CLOCK_IN',
        reason: 'Tippfehler beim Datum',
      })
        .expect(400)
        .expect((res) => {
          expect(res.body.code).toBe('HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE');
        });
      const after = {
        clock: (await clock()).body,
        dayOfOriginal: (await listDay(-2)).body,
        dayOfFuture: (await listDay(1)).body,
      };
      expect(after).toEqual(before);
      const original = after.dayOfOriginal.find(
        (e: { id: string }) => e.id === clockInId,
      );
      expect(original.voided).toBe(false);
      expect(
        after.dayOfFuture.some(
          (e: { source: string }) => e.source === 'CORRECTION',
        ),
      ).toBe(false);
    });

    it('cancels an entry with a reason and answers a second cancel idempotently with 200 (AUT-2690)', async () => {
      const list = await listDay(-1);
      const todayIn = list.body.find(
        (e: { type: string }) => e.type === 'CLOCK_IN',
      );
      const res = await post(
        ownerAuthToken,
        `/api/hr/attendance/${todayIn.id}/cancel`,
        { reason: 'Falsch gestempelt' },
      ).expect(200);
      expect(res.body.state).toBe('CLOCKED_OUT');
      const dayBefore = (await listDay(-1)).body;
      const res2 = await post(
        ownerAuthToken,
        `/api/hr/attendance/${todayIn.id}/cancel`,
        { reason: 'nochmal' },
      ).expect(200);
      expect(res2.body).toEqual(res.body);
      expect((await listDay(-1)).body).toEqual(dayBefore);
    });

    it('requires a reason', async () => {
      await post(ownerAuthToken, `/api/hr/attendance/${clockInId}/cancel`, {
        reason: '   ',
      })
        .expect(400)
        .expect((res) => {
          expect(res.body.code).toBe('ATTENDANCE_NOTE_REQUIRED');
        });
    });

    it('AUT-2401 requires a reason even when the field is missing', async () => {
      await post(ownerAuthToken, `/api/hr/attendance/${clockInId}/cancel`, {})
        .expect(400)
        .expect((res) => {
          expect(res.body.code).toBe('ATTENDANCE_NOTE_REQUIRED');
        });
    });

    it('AUT-2401 summary answers 404 ATTENDANCE_EMPLOYEE_NOT_FOUND for an unknown employee and 400 ATTENDANCE_DAY_INVALID for a bad day', async () => {
      await request(app.getHttpServer())
        .get(
          `/api/hr/attendance/summary?employeeId=00000000-0000-4000-8000-000000000000&day=${utcDateOnly(-30)}`,
        )
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(404)
        .expect((res) => {
          expect(res.body.code).toBe('ATTENDANCE_EMPLOYEE_NOT_FOUND');
        });
      for (const badDay of ['not-a-day', new Date(0).toISOString()]) {
        await request(app.getHttpServer())
          .get(
            `/api/hr/attendance/summary?employeeId=${otherEmployeeId}&day=${encodeURIComponent(badDay)}`,
          )
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(400)
          .expect((res) => {
            expect(res.body.code).toBe('ATTENDANCE_DAY_INVALID');
          });
      }
    });

    it('AUT-3006 adds a break in one step: day totals 8:30 h work and 0:30 h break, all or nothing, tenant scoped', async () => {
      const day = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      // UTC hours inside one Vienna day: 06:00-15:00 UTC is a 9 h shift.
      const at = (time: string) => `${day}T${time}:00.000Z`;
      await post(ownerAuthToken, '/api/hr/attendance/shift', {
        employeeId,
        clockInAt: at('06:00'),
        clockOutAt: at('15:00'),
        note: 'Schicht',
      }).expect(201);
      const pause = {
        employeeId,
        startAt: at('10:00'),
        endAt: at('10:30'),
        note: 'Mittag vergessen',
      };
      const totals = () =>
        request(app.getHttpServer())
          .get(`/api/hr/attendance/summary?employeeId=${employeeId}&day=${day}`)
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);

      await post(techAuthToken, '/api/hr/attendance/break', pause).expect(403);
      await post(ownerAuthToken, '/api/hr/attendance/break', {
        ...pause,
        employeeId: '99999999-9999-4999-8999-999999999999',
      }).expect(404);
      await post(ownerAuthToken, '/api/hr/attendance/break', {
        ...pause,
        startAt: at('14:30'),
        endAt: at('15:30'),
      }).expect(409);
      expect((await totals()).body).toMatchObject({
        workMinutes: 540,
        pauseMinutes: 0,
      });

      await post(ownerAuthToken, '/api/hr/attendance/break', pause).expect(201);
      expect((await totals()).body).toMatchObject({
        workMinutes: 510,
        pauseMinutes: 30,
      });
    });

    it('AUT-2399 adds a whole shift into a gap before later entries, rejects an overlap with the blocking entry and cancels the shift with its partner', async () => {
      const at = (hour: number) => {
        const d = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
        d.setUTCHours(hour, 0, 0, 0);
        return d.toISOString();
      };
      const shift = {
        employeeId,
        clockInAt: at(7),
        clockOutAt: at(15),
        note: 'Schicht vergessen',
      };
      await post(techAuthToken, '/api/hr/attendance/shift', shift).expect(403);
      await post(ownerAuthToken, '/api/hr/attendance/shift', {
        ...shift,
        clockOutAt: new Date(
          Date.parse(shift.clockInAt) + 25 * 3600 * 1000,
        ).toISOString(),
      })
        .expect(400)
        .expect((res) => {
          expect(res.body.code).toBe('ATTENDANCE_SHIFT_TOO_LONG');
        });
      await post(ownerAuthToken, '/api/hr/attendance/shift', shift).expect(201);
      await post(ownerAuthToken, '/api/hr/attendance/shift', {
        ...shift,
        clockInAt: at(10),
        clockOutAt: at(18),
      })
        .expect(409)
        .expect((res) => {
          expect(res.body.code).toBe('ATTENDANCE_SEQUENCE_INVALID');
          expect(res.body.conflictingType).toBe('CLOCK_IN');
          expect(res.body.conflictingAt).toMatch(
            /^\d{2}\.\d{2}\. \d{2}:\d{2}$/,
          );
        });

      // three following shifts after the one that is removed
      const following = [1, 2, 3].map((n) => ({
        ...shift,
        clockInAt: new Date(
          Date.parse(shift.clockInAt) + n * 86_400_000,
        ).toISOString(),
        clockOutAt: new Date(
          Date.parse(shift.clockOutAt) + n * 86_400_000,
        ).toISOString(),
      }));
      for (const next of following) {
        await post(ownerAuthToken, '/api/hr/attendance/shift', next).expect(
          201,
        );
      }

      const from = shift.clockInAt.slice(0, 10);
      const day = await request(app.getHttpServer())
        .get(
          `/api/hr/attendance?from=${from}&to=${from}&employeeId=${employeeId}`,
        )
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      const out = day.body.find(
        (e: { type: string }) => e.type === 'CLOCK_OUT',
      );
      const inn = day.body.find((e: { type: string }) => e.type === 'CLOCK_IN');
      await post(ownerAuthToken, `/api/hr/attendance/${out.id}/cancel`, {
        reason: 'Schicht falsch',
        withPartner: true,
        partnerEventId: inn.id,
      }).expect(200);
      const after = await request(app.getHttpServer())
        .get(
          `/api/hr/attendance?from=${from}&to=${from}&employeeId=${employeeId}`,
        )
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      expect(
        after.body.filter((e: { voided: boolean }) => e.voided),
      ).toHaveLength(2);
      const rest = await request(app.getHttpServer())
        .get(
          `/api/hr/attendance?from=${following[0].clockInAt.slice(0, 10)}&to=${following[2].clockOutAt.slice(0, 10)}&employeeId=${employeeId}`,
        )
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      expect(rest.body).toHaveLength(6);
      expect(
        rest.body.filter((e: { voided: boolean }) => e.voided),
      ).toHaveLength(0);
    });

    it.each(['cancel', 'correct'])(
      'TECH receives 403 on %s',
      async (action) => {
        await post(techAuthToken, `/api/hr/attendance/${clockInId}/${action}`, {
          reason: 'x',
        }).expect(403);
      },
    );

    it('AUT-3008 shows who changed a punch, when, the old value and the reason, to the manager and to the employee', async () => {
      // An own earlier day of the employee: the employee view must show it although it is not today.
      await post(ownerAuthToken, '/api/hr/attendance/shift', {
        employeeId: techEmployeeId,
        clockInAt: day(-6, '07:00'),
        clockOutAt: day(-6, '16:00'),
        note: 'Nachtrag',
      }).expect(201);
      const original = await runWithTenantContext(tenantId, () =>
        basePrisma.attendanceEvent.findFirstOrThrow({
          where: {
            tenant_id: tenantId,
            employee_id: techEmployeeId,
            type: 'CLOCK_OUT',
            occurred_at: new Date(day(-6, '16:00')),
          },
        }),
      );
      const before = original.occurred_at.toISOString();
      const earlier = day(-6, '15:00');
      const corrected = await post(
        ownerAuthToken,
        `/api/hr/attendance/${original.id}/correct`,
        { occurredAt: earlier, reason: 'Zu spät gestempelt' },
      ).expect(200);
      const replacementId = corrected.body.event.id as string;

      const own = await request(app.getHttpServer())
        .get('/api/hr/me/clock')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);
      const mine = own.body.ownChanges.find(
        (e: { id: string }) => e.id === replacementId,
      );
      expect(mine.change).toMatchObject({
        kind: 'CHANGED',
        previousAt: before,
        reason: 'Zu spät gestempelt',
      });
      expect(mine.change.at).toEqual(expect.any(String));

      // The owner has no employee record or name here, so the name is added first.
      await basePrisma.user.update({
        where: { firebaseUid: ownerUserId },
        data: { firstName: 'Olga', lastName: 'Owner' },
      });
      const date = before.slice(0, 10);
      const list = await request(app.getHttpServer())
        .get(
          `/api/hr/attendance?from=${date}&to=${date}&employeeId=${techEmployeeId}`,
        )
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      const shown = list.body.find(
        (e: { id: string }) => e.id === replacementId,
      );
      expect(shown.change).toMatchObject({
        kind: 'CHANGED',
        byName: 'Olga Owner',
        previousAt: before,
      });

      // Another tenant's punches never appear in the own changes.
      expect(
        own.body.ownChanges.map((e: { id: string }) => e.id),
      ).not.toContain(crossTenantEventId);
    });

    it('returns 404 ATTENDANCE_EVENT_NOT_FOUND for an event of another tenant', async () => {
      await post(
        ownerAuthToken,
        `/api/hr/attendance/${crossTenantEventId}/cancel`,
        {
          reason: 'fremd',
        },
      )
        .expect(404)
        .expect((res) => {
          expect(res.body.code).toBe('ATTENDANCE_EVENT_NOT_FOUND');
        });
    });
  });

  describe('My Attendance (/api/hr/me/attendance/events, AUT-3021)', () => {
    // Far enough back that no other test of this file writes into the range.
    const day = utcDateOnly(-200);
    const range = `from=${day}&to=${day}`;
    let salesToken: string;
    let salesEmployeeId: string;

    const get = (token: string, url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${token}`);

    async function seedShift(tenant: string, employeeId: string, out: string) {
      await runWithTenantContext(tenant, async () => {
        await basePrisma.attendanceEvent.createMany({
          data: [
            { type: 'CLOCK_IN' as const, at: '08:00' },
            { type: 'CLOCK_OUT' as const, at: out },
          ].map(({ type, at }) => ({
            tenant_id: tenant,
            employee_id: employeeId,
            type,
            source: 'SELF' as const,
            occurred_at: new Date(`${day}T${at}:00Z`),
          })),
        });
      });
    }

    beforeAll(async () => {
      await runWithTenantContext(tenantId, async () => {
        const uid = `e2e-sales-hr-${Date.now()}`;
        const user = await basePrisma.user.create({
          data: { firebaseUid: uid, email: `${uid}@test.local` },
        });
        await seedTestTenantMember(basePrisma, {
          tenantId,
          userId: user.id,
          role: 'SALES',
        });
        salesToken = authService.createTestToken({
          sub: uid,
          email: user.email,
          tenantId,
          role: 'SALES',
        });
        const employee = await seedTestEmployee(basePrisma, {
          tenantId,
          name: 'Sales Advisor',
          role: 'SERVICE_ADVISOR',
          userId: user.id,
        });
        salesEmployeeId = employee.id;
      });
      await seedShift(tenantId, techEmployeeId, '16:00');
      await seedShift(tenantId, salesEmployeeId, '12:00');
      await seedShift(crossTenant.tenantId, crossTenantEmployeeId, '18:00');
    });

    it.each([
      ['TECH', () => techAuthToken, () => techEmployeeId, 480],
      ['SALES', () => salesToken, () => salesEmployeeId, 240],
    ])(
      '%s gets only their own past day and totals',
      async (_role, token, employeeId, minutes) => {
        const events = await get(
          token(),
          `/api/hr/me/attendance/events?${range}`,
        );
        expect(events.status).toBe(200);
        expect(
          events.body.map((e: { employeeId: string }) => e.employeeId),
        ).toEqual([employeeId(), employeeId()]);

        const totals = await get(
          token(),
          `/api/hr/me/attendance/day-totals?${range}`,
        ).expect(200);
        expect(totals.body).toEqual([
          expect.objectContaining({
            employeeId: employeeId(),
            day,
            workMinutes: minutes,
          }),
        ]);
      },
    );

    it('a foreign employeeId in the query never widens the result', async () => {
      for (const path of ['attendance', 'attendance/day-totals']) {
        const res = await get(
          techAuthToken,
          `/api/hr/me/${path}?${range}&employeeId=${salesEmployeeId}`,
        );
        expect(JSON.stringify(res.body)).not.toContain(salesEmployeeId);
      }
    });

    it('SALES receives 403 on the times of other people', async () => {
      await get(salesToken, `/api/hr/attendance?${range}`).expect(403);
      await get(salesToken, `/api/hr/attendance/day-totals?${range}`).expect(
        403,
      );
      await get(
        salesToken,
        `/api/hr/attendance/summary?employeeId=${techEmployeeId}&day=${day}`,
      ).expect(403);
      await get(
        salesToken,
        `/api/hr/attendance/${techEmployeeId}/clock`,
      ).expect(403);
    });

    it('returns an empty list for a range without events and 403 without an employee record', async () => {
      const empty = utcDateOnly(-300);
      const res = await get(
        techAuthToken,
        `/api/hr/me/attendance/day-totals?from=${empty}&to=${empty}`,
      ).expect(200);
      expect(res.body).toEqual([]);
      await get(
        unlinkedTechToken,
        `/api/hr/me/attendance/events?${range}`,
      ).expect(403);
    });
  });

  describe('AUT-3018 month report per role', () => {
    const tokens: Record<string, string> = {};
    // Far enough back that no other test of this file writes into the day.
    const day = utcDateOnly(-240);
    const reads = () => [
      `/api/hr/attendance?from=${day}&to=${day}`,
      `/api/hr/attendance/day-totals?from=${day}&to=${day}`,
      `/api/hr/attendance/calendar?from=${day}&to=${day}`,
      '/api/hr/attendance/report-context',
      `/api/hr/attendance/home-sites?day=${day}`,
      `/api/hr/attendance/hints?from=${day}&to=${day}`,
    ];

    beforeAll(async () => {
      const authService = app.get<AuthService>(AuthService);
      await runWithTenantContext(tenantId, async () => {
        for (const role of ['ACCOUNTING', 'SALES'] as const) {
          const uid = `e2e-${role}-hr-${Date.now()}`;
          const user = await basePrisma.user.create({
            data: { firebaseUid: uid, email: `${uid}@test.local` },
          });
          await seedTestTenantMember(basePrisma, {
            tenantId,
            userId: user.id,
            role,
          });
          // Only staff of the own sites is visible (AUT-4928).
          await basePrisma.siteMembership.create({
            data: {
              tenant_id: tenantId,
              user_id: user.id,
              site_id: await resolveTestMainSiteId(basePrisma, tenantId),
              is_active: true,
            },
          });
          tokens[role] = authService.createTestToken({
            sub: uid,
            email: user.email,
            tenantId,
            role,
          });
        }
        await basePrisma.leaveRequest.create({
          data: {
            tenant_id: tenantId,
            employee_id: otherEmployeeId,
            start_on: new Date(`${day}T00:00:00Z`),
            end_on: new Date(`${day}T00:00:00Z`),
            leave_type: 'SICK',
            minutes_charged: 480,
            note: 'Diagnose',
          },
        });
        await basePrisma.attendanceEvent.create({
          data: {
            tenant_id: tenantId,
            employee_id: otherEmployeeId,
            type: 'CLOCK_IN',
            source: 'MANAGER',
            occurred_at: new Date(`${day}T08:00:00Z`),
            note: 'Nachtrag',
          },
        });
      });
    });

    const get = (token: string, url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${token}`);

    it('ACCOUNTING reads the month events, day totals and names without an employee record', async () => {
      for (const url of reads()) {
        await get(tokens.ACCOUNTING, url).expect(200);
      }
      const context = await get(
        tokens.ACCOUNTING,
        '/api/hr/attendance/report-context',
      ).expect(200);
      expect(context.body.timezone).toBeTruthy();
      expect(context.body.employees).toContainEqual({
        id: otherEmployeeId,
        name: 'Desk Employee',
        isActive: true,
      });
      expect(
        context.body.employees.map((e: { id: string }) => e.id),
      ).not.toContain(crossTenantEmployeeId);
    });

    it('home sites name the schedule site of the own tenant only (AUT-3027)', async () => {
      const siteId = await runWithTenantContext(tenantId, async () => {
        const site = await resolveTestMainSiteId(basePrisma, tenantId);
        await basePrisma.employeeWorkSchedule.create({
          data: {
            tenant_id: tenantId,
            employee_id: otherEmployeeId,
            site_id: site,
            effective_from: new Date(`${day}T00:00:00Z`),
          },
        });
        return site;
      });
      const { body } = await get(
        tokens.ACCOUNTING,
        `/api/hr/attendance/home-sites?day=${day}`,
      ).expect(200);
      expect(body.sites.map((s: { id: string }) => s.id)).toContain(siteId);
      expect(body.employees).toContainEqual({
        employeeId: otherEmployeeId,
        siteId,
        siteName: expect.any(String),
      });
      expect(
        body.employees.map((e: { employeeId: string }) => e.employeeId),
      ).not.toContain(crossTenantEmployeeId);
      // Later tests expect this employee without a work schedule.
      await runWithTenantContext(tenantId, () =>
        basePrisma.employeeWorkSchedule.deleteMany({
          where: { tenant_id: tenantId, employee_id: otherEmployeeId },
        }),
      );
    });

    it('ACCOUNTING sees the sick day and the punch, but no absence or entry texts', async () => {
      const calendar = await get(
        tokens.ACCOUNTING,
        `/api/hr/attendance/calendar?from=${day}&to=${day}`,
      ).expect(200);
      expect(calendar.body).toContainEqual(
        expect.objectContaining({
          employeeId: otherEmployeeId,
          day,
          absences: [{ type: 'SICK', minutes: 480 }],
        }),
      );
      expect(JSON.stringify(calendar.body)).not.toContain('Diagnose');
      const events = await get(
        tokens.ACCOUNTING,
        `/api/hr/attendance?from=${day}&to=${day}`,
      ).expect(200);
      expect(events.body).toEqual([
        expect.objectContaining({
          employeeId: otherEmployeeId,
          note: null,
          voidReason: null,
          change: null,
        }),
      ]);
    });

    it.each(['SALES', 'TECH'])(
      '%s receives 403 on every month report read',
      async (role) => {
        const token = role === 'TECH' ? techAuthToken : tokens[role];
        for (const url of reads()) {
          await get(token, url).expect(403);
        }
      },
    );

    it('ACCOUNTING receives 403 on the other attendance reads and on every attendance write', async () => {
      await get(
        tokens.ACCOUNTING,
        `/api/hr/attendance/summary?employeeId=${otherEmployeeId}&day=${day}`,
      ).expect(403);
      await get(
        tokens.ACCOUNTING,
        `/api/hr/attendance/${otherEmployeeId}/clock`,
      ).expect(403);
      await get(tokens.ACCOUNTING, '/api/employees').expect(403);
      await get(tokens.ACCOUNTING, '/api/hr/attendance/rules').expect(403);
      await request(app.getHttpServer())
        .put('/api/hr/attendance/rules')
        .set('Authorization', `Bearer ${tokens.ACCOUNTING}`)
        .send({})
        .expect(403);
      await get(tokens.ACCOUNTING, '/api/hr/attendance-requests').expect(403);
      const eventId = '00000000-0000-4000-8000-000000000000';
      for (const url of [
        '/api/hr/me/clock',
        '/api/hr/attendance',
        '/api/hr/attendance/shift',
        '/api/hr/attendance/break',
        `/api/hr/attendance/${eventId}/cancel`,
        `/api/hr/attendance/${eventId}/correct`,
        `/api/hr/attendance/${eventId}/confirm-review`,
        `/api/hr/attendance-requests/${eventId}/approve`,
        `/api/hr/attendance-requests/${eventId}/reject`,
      ]) {
        await request(app.getHttpServer())
          .post(url)
          .set('Authorization', `Bearer ${tokens.ACCOUNTING}`)
          .send({})
          .expect(403);
      }
    });
  });
});
