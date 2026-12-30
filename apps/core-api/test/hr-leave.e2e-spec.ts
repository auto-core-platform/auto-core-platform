import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { HrLeaveRecalcService } from '../src/hr/hr-leave-recalc.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  HR_TEST_ALLOWANCE_30_MINUTES,
  HR_TEST_ANNUAL_LEAVE_MINUTES,
  HR_TEST_CARRYOVER_5_MINUTES,
  HR_TEST_REMAINING_AFTER_WEEK_MINUTES,
  HR_TEST_THREE_DAY_LEAVE_MINUTES,
  HR_TEST_WEEK_LEAVE_MINUTES,
  runWithTenantContext,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const VIENNA_TIMEZONE = 'Europe/Vienna';

// Calendar dates in the tenant timezone, the same clock the API uses for "today".
function viennaDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: VIENNA_TIMEZONE,
  }).format(date);
}

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function firstMondayOfYear(year: number): string {
  const jan1 = `${year}-01-01`;
  const weekday = new Date(`${jan1}T00:00:00.000Z`).getUTCDay();
  return addDays(jan1, (8 - weekday) % 7);
}

/** Day offset before the seeded hire date (1 Jan of the fixture year). */
function dayBeforeHire(offsetDays: number): string {
  return new Date(Date.UTC(2026, 0, 1 - offsetDays)).toISOString().slice(0, 10);
}

describe('HR Leave Booking & Remaining Workdays (e2e)', () => {
  // Bookings start on the first Monday of next year: the self-cancel guard rejects leave whose start
  // is already past, and that date is always ahead of today. Every window below stays inside that
  // one year, so the balance queries use bookingYear.
  const currentYear = Number(viennaDate(new Date()).slice(0, 4));
  const bookingYear = currentYear + 1;
  const bookingStart = firstMondayOfYear(bookingYear);

  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let fixtureTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let techAuthToken: string;
  let salesAuthToken: string;
  let ownerAuthToken: string;
  let techEmployeeId: string;
  let deskEmployeeId: string;
  let scheduleChangeEmployeeId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);

    fixtureTenant = await createTestTenant(basePrisma, 'hr-leave');
    tenantId = fixtureTenant.tenantId;

    await runWithTenantContext(tenantId, async () => {
      const techFirebaseUid = `e2e-tech-leave-${Date.now()}`;
      const techUser = await basePrisma.user.create({
        data: {
          firebaseUid: techFirebaseUid,
          email: `e2e-tech-leave-${Date.now()}@test.local`,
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
        name: 'Tech Leave Mechanic',
        role: 'MECHANIC',
        userId: techUser.id,
        hiredOn: new Date('2026-01-01T00:00:00.000Z'),
      });
      techEmployeeId = techEmployee.id;

      const salesFirebaseUid = `e2e-sales-leave-${Date.now()}`;
      const salesUser = await basePrisma.user.create({
        data: {
          firebaseUid: salesFirebaseUid,
          email: `e2e-sales-leave-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: salesUser.id,
        role: 'SALES',
      });
      salesAuthToken = authService.createTestToken({
        sub: salesFirebaseUid,
        email: salesUser.email,
        tenantId,
        role: 'SALES',
      });
      const deskEmployee = await seedTestEmployee(basePrisma, {
        tenantId,
        name: 'Sales Advisor',
        role: 'SERVICE_ADVISOR',
        userId: salesUser.id,
        hiredOn: new Date('2026-01-01T00:00:00.000Z'),
      });
      deskEmployeeId = deskEmployee.id;

      const scheduleChangeEmployee = await seedTestEmployee(basePrisma, {
        tenantId,
        name: 'Schedule Change Mechanic',
        role: 'MECHANIC',
        annualLeaveMinutes: 30000,
        hiredOn: new Date('2026-01-01T00:00:00.000Z'),
      });
      scheduleChangeEmployeeId = scheduleChangeEmployee.id;

      await basePrisma.employeeWorkSchedule.create({
        data: {
          tenant_id: tenantId,
          employee_id: scheduleChangeEmployeeId,
          effective_from: new Date('2026-09-14T00:00:00.000Z'),
          days: {
            create: Array.from({ length: 7 }, (_, index) => {
              const weekday = index + 1;
              const isWorking = weekday <= 6;
              return {
                weekday,
                is_working: isWorking,
                start_time: isWorking ? '08:00' : null,
                end_time: isWorking
                  ? weekday === 6
                    ? '12:00'
                    : '16:00'
                  : null,
                break_minutes: 0,
              };
            }),
          },
        },
      });

      const ownerFirebaseUid = `e2e-owner-leave-${Date.now()}`;
      const ownerUser = await basePrisma.user.create({
        data: {
          firebaseUid: ownerFirebaseUid,
          email: `e2e-owner-leave-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: ownerUser.id,
        role: 'OWNER',
      });
      ownerAuthToken = authService.createTestToken({
        sub: ownerFirebaseUid,
        email: ownerUser.email,
        tenantId,
        role: 'OWNER',
      });
    });
  });

  afterAll(async () => {
    if (fixtureTenant) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app);
  });

  describe('Hire year and 25 years of service (AUT-4241)', () => {
    let newHireId: string;
    // Far more than 25 service years before the booking year, whenever the suite runs.
    const longServiceFrom = () =>
      `${Number(bookingStart.slice(0, 4)) - 35}-01-01`;

    beforeAll(async () => {
      await runWithTenantContext(tenantId, async () => {
        const newHire = await seedTestEmployee(basePrisma, {
          tenantId,
          name: 'New Hire AUT-4241',
          role: 'PARTS_CLERK',
          annualLeaveMinutes: 12000,
          // Hired on the first Monday of next year: the booking below is in the first six months.
          hiredOn: new Date(`${bookingStart}T00:00:00.000Z`),
        });
        newHireId = newHire.id;
      });
    });

    it('books beyond the earned leave with a hint only', async () => {
      const range = {
        employeeId: newHireId,
        startOn: bookingStart,
        endOn: addDays(bookingStart, 11),
      };
      const preview = await request(app.getHttpServer())
        .get('/api/hr/leave/preview')
        .query(range)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);

      expect(preview.body.bookable).toBe(true);
      expect(preview.body.parts[0].accruedMinutes).toBeLessThan(
        preview.body.parts[0].minutesCharged,
      );
      await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send(range)
        .expect(201);
    });

    it('forbids the service date for SALES (403)', async () => {
      await request(app.getHttpServer())
        .patch(`/api/employees/${deskEmployeeId}`)
        .set('Authorization', `Bearer ${salesAuthToken}`)
        .send({ leaveServiceFrom: longServiceFrom() })
        .expect(403);
    });

    it('suggests the raise for an old service date and drops it once confirmed', async () => {
      const patched = await request(app.getHttpServer())
        .patch(`/api/employees/${newHireId}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({ leaveServiceFrom: longServiceFrom() })
        .expect(200);
      expect(patched.body.leaveServiceFrom).toBe(longServiceFrom());

      const before = await request(app.getHttpServer())
        .get(`/api/employees/${newHireId}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      expect(before.body.leaveRaiseMinutes).toBeGreaterThan(
        before.body.annualLeaveMinutes,
      );

      await request(app.getHttpServer())
        .patch(`/api/hr/employees/${newHireId}/leave-balance`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          year: before.body.leaveBalanceYear,
          allowanceMinutes: before.body.leaveRaiseMinutes,
        })
        .expect(200);

      const after = await request(app.getHttpServer())
        .get(`/api/employees/${newHireId}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      expect(after.body.annualLeaveMinutes).toBe(before.body.leaveRaiseMinutes);
      expect(after.body.leaveRaiseMinutes).toBeNull();
    });
  });

  describe('Self Leave Management (/api/hr/me/leave)', () => {
    it('GET /api/hr/me/leave initializes yearly balance and returns full annual allowance remaining', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/hr/me/leave')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);

      expect(res.body.year).toBe(currentYear);
      expect(res.body.allowanceMinutes).toBe(HR_TEST_ANNUAL_LEAVE_MINUTES);
      expect(res.body.carryoverMinutes).toBe(0);
      expect(res.body.remainingMinutes).toBe(HR_TEST_ANNUAL_LEAVE_MINUTES);
      expect(res.body.bookings).toEqual([]);
    });

    it('books leave over New Year in one step, split per calendar year', async () => {
      // Two years past the other tests' booking year, so no test shares its range or balance.
      const yearEnd = bookingYear + 1;
      const nextYear = yearEnd + 1;
      const parts = [
        [yearEnd, `${yearEnd}-12-28`, `${yearEnd}-12-31`],
        [nextYear, `${nextYear}-01-01`, `${nextYear}-01-08`],
      ] as const;
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/leave')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({
          startOn: parts[0][1],
          endOn: parts[1][2],
          note: 'New Year trip',
        })
        .expect(201);
      expect(res.body.startOn).toBe(parts[0][1]);
      expect(res.body.endOn).toBe(parts[0][2]);

      for (const [year, startOn, endOn] of parts) {
        const mine = await request(app.getHttpServer())
          .get(`/api/hr/me/leave?year=${year}`)
          .set('Authorization', `Bearer ${techAuthToken}`)
          .expect(200);
        const part = mine.body.bookings.find(
          (b: { startOn: string }) => b.startOn === startOn,
        );
        expect(part).toMatchObject({ endOn, note: 'New Year trip' });
        expect(mine.body.remainingMinutes).toBe(
          HR_TEST_ANNUAL_LEAVE_MINUTES - part.minutesCharged,
        );
      }

      const team = await request(app.getHttpServer())
        .get(`/api/hr/leave?from=${yearEnd}-12-01&to=${nextYear}-01-31`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      const mineInTeam = team.body
        .filter((b: { employeeId: string }) => b.employeeId === techEmployeeId)
        .map((b: { startOn: string; endOn: string }) => [b.startOn, b.endOn]);
      expect(mineInTeam).toEqual([
        [parts[0][1], parts[0][2]],
        [parts[1][1], parts[1][2]],
      ]);
    });

    it('rejects endOn before startOn with 400', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/leave')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({
          startOn: addDays(bookingStart, 4),
          endOn: bookingStart,
        })
        .expect(400);

      expect(res.body.code).toBe('LEAVE_END_BEFORE_START');
      expect(res.body.message).toContain('on or after startOn');
    });

    it('rejects leave on closed days (zero chargeable minutes) with 400', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/leave')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({
          startOn: addDays(bookingStart, 6),
          endOn: addDays(bookingStart, 6),
        })
        .expect(400);

      expect(res.body.code).toBe('LEAVE_NO_WORKDAYS');
      expect(res.body.message).toContain('zero chargeable minutes');
    });

    it('rejects a self-booking that starts before today with 400 LEAVE_START_IN_PAST (AUT-1424)', async () => {
      const yesterday = addDays(viennaDate(new Date()), -1);
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/leave')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({ startOn: yesterday, endOn: yesterday })
        .expect(400);

      expect(res.body.code).toBe('LEAVE_START_IN_PAST');
    });

    let createdBookingId: string;

    it('successfully books a work week and snapshots minutesCharged', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/leave')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({
          startOn: bookingStart,
          endOn: addDays(bookingStart, 4),
          note: 'Work week holiday',
        })
        .expect(201);

      expect(res.body.id).toBeDefined();
      expect(res.body.employeeId).toBe(techEmployeeId);
      expect(res.body.startOn).toBe(bookingStart);
      expect(res.body.endOn).toBe(addDays(bookingStart, 4));
      expect(res.body.status).toBe('BOOKED');
      expect(res.body.minutesCharged).toBe(HR_TEST_WEEK_LEAVE_MINUTES);
      createdBookingId = res.body.id;

      const getRes = await request(app.getHttpServer())
        .get(`/api/hr/me/leave?year=${bookingYear}`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);

      expect(getRes.body.remainingMinutes).toBe(
        HR_TEST_REMAINING_AFTER_WEEK_MINUTES,
      );
      expect(getRes.body.bookings).toHaveLength(1);
      expect(getRes.body.bookings[0].id).toBe(createdBookingId);
    });

    it('rejects overlapping leave booking with 409 Conflict', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/leave')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({
          startOn: addDays(bookingStart, 3),
          endOn: addDays(bookingStart, 11),
        })
        .expect(409);

      expect(res.body.code).toBe('LEAVE_OVERLAP');
      expect(res.body.startOn).toBe(bookingStart);
      expect(res.body.endOn).toBe(addDays(bookingStart, 4));
      expect(res.body.message).toContain('overlaps');
    });

    it('rejects booking when minutesCharged exceeds remaining allowance with 409 Conflict', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/me/leave')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .send({
          startOn: addDays(bookingStart, 21),
          endOn: addDays(bookingStart, 53),
        })
        .expect(409);

      expect(res.body.code).toBe('LEAVE_INSUFFICIENT_BALANCE');
      expect(res.body.requestedHours).toEqual(expect.any(String));
      expect(res.body.remainingHours).toBe('167.1');
      expect(res.body.message).toContain('Not enough remaining leave time');
    });

    it('GET /api/hr/leave/preview reports workdays and remaining leave for the own employee without writing', async () => {
      const startOn = bookingStart;
      const endOn = addDays(bookingStart, 4);
      const before = await request(app.getHttpServer())
        .get(`/api/hr/me/leave?year=${bookingYear}`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);
      const res = await request(app.getHttpServer())
        .get(`/api/hr/leave/preview?startOn=${startOn}&endOn=${endOn}`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);

      expect(res.body.parts).toHaveLength(1);
      const [part] = res.body.parts;
      expect(part.year).toBe(bookingYear);
      expect(res.body.workdays).toBeGreaterThan(0);
      expect(res.body.minutesCharged).toBeGreaterThan(0);
      expect(part.remainingAfterMinutes).toBe(
        part.remainingBeforeMinutes - res.body.minutesCharged,
      );
      expect(res.body.bookable).toBe(true);

      const after = await request(app.getHttpServer())
        .get(`/api/hr/me/leave?year=${bookingYear}`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);
      expect(after.body.bookings).toEqual(before.body.bookings);
    });

    it('GET /api/hr/leave/preview is not bookable when the range exceeds the remaining allowance', async () => {
      const res = await request(app.getHttpServer())
        .get(
          `/api/hr/leave/preview?startOn=${addDays(bookingStart, 21)}&endOn=${addDays(bookingStart, 53)}`,
        )
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);

      expect(res.body.bookable).toBe(false);
      expect(res.body.parts[0].remainingAfterMinutes).toBeLessThan(0);
    });

    it('GET /api/hr/leave/preview splits a range spanning two years like the booking', async () => {
      const res = await request(app.getHttpServer())
        .get(
          `/api/hr/leave/preview?startOn=${addDays(bookingStart, 350)}&endOn=${addDays(bookingStart, 380)}`,
        )
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);

      const years = res.body.parts.map((part: { year: number }) => part.year);
      expect(years).toEqual([...years].sort());
      expect(new Set(years).size).toBe(years.length);
      expect(res.body.minutesCharged).toBe(
        res.body.parts.reduce(
          (sum: number, part: { minutesCharged: number }) =>
            sum + part.minutesCharged,
          0,
        ),
      );
    });

    it('cancels leave booking and restores remaining minutes', async () => {
      const cancelRes = await request(app.getHttpServer())
        .post(`/api/hr/leave/${createdBookingId}/cancel`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);

      expect(cancelRes.body.status).toBe('CANCELLED');

      const getRes = await request(app.getHttpServer())
        .get(`/api/hr/me/leave?year=${bookingYear}`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);

      expect(getRes.body.remainingMinutes).toBe(HR_TEST_ANNUAL_LEAVE_MINUTES);
    });

    it('answers a repeated cancel by the owner with 200 and the same body (AUT-2690)', async () => {
      const cancel = () =>
        request(app.getHttpServer())
          .post(`/api/hr/leave/${createdBookingId}/cancel`)
          .set('Authorization', `Bearer ${techAuthToken}`)
          .expect(200);
      const first = await cancel();
      const again = await cancel();

      expect(again.body).toEqual(first.body);
      const getRes = await request(app.getHttpServer())
        .get(`/api/hr/me/leave?year=${bookingYear}`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(200);
      expect(getRes.body.remainingMinutes).toBe(HR_TEST_ANNUAL_LEAVE_MINUTES);
    });

    it('employee cannot cancel another employee leave booking', async () => {
      const salesBookingRes = await request(app.getHttpServer())
        .post('/api/hr/me/leave')
        .set('Authorization', `Bearer ${salesAuthToken}`)
        .send({
          startOn: addDays(bookingStart, 21),
          endOn: addDays(bookingStart, 25),
        })
        .expect(201);

      const salesBookingId = salesBookingRes.body.id;

      const res = await request(app.getHttpServer())
        .post(`/api/hr/leave/${salesBookingId}/cancel`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(404);
      expect(res.body.employee).toBeUndefined();
      expect(res.body.employeeId).toBeUndefined();
    });

    it('refuses self-cancel of own SICK leave with 403 and lets the office cancel it (AUT-4223)', async () => {
      const day = addDays(bookingStart, 98);
      const booked = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: techEmployeeId,
          startOn: day,
          endOn: day,
          leaveType: 'SICK',
        })
        .expect(201);

      const refused = await request(app.getHttpServer())
        .post(`/api/hr/leave/${booked.body.id}/cancel`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(403);
      expect(refused.body.code).toBe('LEAVE_CANCEL_OFFICE_ONLY');
      await runWithTenantContext(tenantId, async () => {
        const row = await basePrisma.leaveRequest.findFirst({
          where: { id: booked.body.id, tenant_id: tenantId },
        });
        expect(row?.status).toBe('BOOKED');
      });

      const cancelled = await request(app.getHttpServer())
        .post(`/api/hr/leave/${booked.body.id}/cancel`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');
    });
  });

  describe('Manager Leave Management & Team Queries', () => {
    let deskBookingId: string;
    let deskBookingStart: string;
    let deskBookingEnd: string;

    it('seeds a seven-day schedule and default minute allowance on employee create', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/employees')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          name: 'Default Allowance Mechanic',
          role: 'MECHANIC',
          hiredOn: '2026-01-01',
        })
        .expect(201);

      // Standard full-time model: 38.5 h/week = 462 min per workday, 25 days.
      expect(response.body.annualLeaveMinutes).toBe(25 * 462);

      const schedule = await runWithTenantContext(
        tenantId,
        async () =>
          await basePrisma.employeeWorkSchedule.findFirst({
            where: {
              tenant_id: tenantId,
              employee_id: response.body.id,
            },
            include: { days: true },
          }),
      );
      expect(schedule?.days).toHaveLength(7);
    });

    it('charges different minutes before and after a schedule change', async () => {
      const beforeChange = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: scheduleChangeEmployeeId,
          startOn: '2026-09-07',
          endOn: '2026-09-11',
        })
        .expect(201);

      const afterChange = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: scheduleChangeEmployeeId,
          startOn: '2026-09-14',
          endOn: '2026-09-18',
        })
        .expect(201);

      expect(beforeChange.body.minutesCharged).toBe(2850);
      expect(afterChange.body.minutesCharged).toBe(2400);
    });

    it('OWNER can book leave for another employee via POST /api/hr/leave', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: deskEmployeeId,
          startOn: '2026-09-14',
          endOn: '2026-09-18',
          note: 'Booked by manager',
        })
        .expect(201);

      expect(res.body.employeeId).toBe(deskEmployeeId);
      expect(res.body.minutesCharged).toBe(HR_TEST_WEEK_LEAVE_MINUTES);
      deskBookingId = res.body.id;
    });

    it('OWNER can update leave dates and note via PATCH /api/hr/leave/:id', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/hr/leave/${deskBookingId}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          startOn: '2026-09-14',
          endOn: '2026-09-16',
          note: 'Shortened trip',
        })
        .expect(200);

      expect(res.body.minutesCharged).toBe(HR_TEST_THREE_DAY_LEAVE_MINUTES);
      expect(res.body.note).toBe('Shortened trip');
      deskBookingStart = res.body.startOn;
      deskBookingEnd = res.body.endOn;
    });

    it('writes the audit rows of a leave booking and its edit without the note text (AUT-2667)', async () => {
      const rows = await runWithTenantContext(tenantId, () =>
        basePrisma.auditLog.findMany({
          where: {
            tenant_id: tenantId,
            entity_type: 'LeaveRequest',
            entity_id: deskBookingId,
          },
        }),
      );

      expect(rows.map((row) => row.action)).toEqual(
        expect.arrayContaining(['UPDATE']),
      );
      for (const row of rows) {
        expect(row.entity_label).toBeNull();
        expect(JSON.stringify([row.before, row.after, row.diff])).not.toMatch(
          /Booked by manager|Shortened trip/,
        );
      }
      const update = rows.find((row) => row.action === 'UPDATE');
      expect(update?.changed_fields).toContain('note');
      expect(update?.after).toMatchObject({ note: '[OMITTED]' });
    });

    it('previews without the edited booking and changes its type via PATCH (AUT-3104)', async () => {
      const preview = (excludeLeaveId?: string) =>
        request(app.getHttpServer())
          .get('/api/hr/leave/preview')
          .query({
            employeeId: deskEmployeeId,
            startOn: deskBookingStart,
            endOn: deskBookingEnd,
            ...(excludeLeaveId ? { excludeLeaveId } : {}),
          })
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);
      const counted = await preview();
      const excluded = await preview(deskBookingId);
      expect(excluded.body.parts[0].remainingBeforeMinutes).toBe(
        counted.body.parts[0].remainingBeforeMinutes +
          HR_TEST_THREE_DAY_LEAVE_MINUTES,
      );

      const patch = (leaveType: string) =>
        request(app.getHttpServer())
          .patch(`/api/hr/leave/${deskBookingId}`)
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .send({ leaveType })
          .expect(200);
      const sick = await patch('SICK');
      expect(sick.body.leaveType).toBe('SICK');
      const afterSick = await preview();
      expect(afterSick.body.parts[0].remainingBeforeMinutes).toBe(
        excluded.body.parts[0].remainingBeforeMinutes,
      );
      await patch('VACATION');
    });

    it.each([
      ['SALES', () => salesAuthToken],
      ['TECH', () => techAuthToken],
    ])(
      'PATCH /api/hr/leave/:id returns 403 for %s and leaves the booking unchanged (AUT-3104)',
      async (_role, token) => {
        const booking = async () => {
          const rows = await request(app.getHttpServer())
            .get(`/api/hr/leave?employeeId=${deskEmployeeId}`)
            .set('Authorization', `Bearer ${ownerAuthToken}`)
            .expect(200);
          return (rows.body as Array<{ id: string }>).find(
            (row) => row.id === deskBookingId,
          );
        };
        const before = await booking();
        expect(before).toMatchObject({ leaveType: 'VACATION' });

        await request(app.getHttpServer())
          .patch(`/api/hr/leave/${deskBookingId}`)
          .set('Authorization', `Bearer ${token()}`)
          .send({ leaveType: 'SICK' })
          .expect(403);

        expect(await booking()).toEqual(before);
      },
    );

    it('books SICK leave whose type and note SALES sees on the own row, as OWNER does (AUT-1433)', async () => {
      const sickStart = addDays(bookingStart, 70);
      const sickEnd = addDays(sickStart, 1);
      const booked = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: deskEmployeeId,
          startOn: sickStart,
          endOn: sickEnd,
          note: 'Grippe',
          leaveType: 'SICK',
        })
        .expect(201);
      expect(booked.body.leaveType).toBe('SICK');

      const ownerRows = await request(app.getHttpServer())
        .get(`/api/hr/leave?from=${sickStart}&to=${sickEnd}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      const ownerRow = ownerRows.body.find(
        (row: { id: string }) => row.id === booked.body.id,
      );
      expect(ownerRow).toMatchObject({ leaveType: 'SICK', note: 'Grippe' });

      const salesRows = await request(app.getHttpServer())
        .get(`/api/hr/leave?from=${sickStart}&to=${sickEnd}`)
        .set('Authorization', `Bearer ${salesAuthToken}`)
        .expect(200);
      const salesRow = salesRows.body.find(
        (row: { id: string }) => row.id === booked.body.id,
      );
      // The booking is the SALES user's own, so it keeps its type and note.
      expect(salesRow).toMatchObject({ leaveType: 'SICK', note: 'Grippe' });
    });

    it('shows SALES every colleague leave type only as ABSENT while OWNER sees the types (AUT-3096)', async () => {
      const types = [
        'VACATION',
        'TIME_OFF_IN_LIEU',
        'SICK',
        'SPECIAL',
        'VOCATIONAL_SCHOOL',
        'OTHER',
      ];
      const first = addDays(bookingStart, 84);
      const last = addDays(first, types.length * 7);
      const ids: string[] = [];
      for (const [index, leaveType] of types.entries()) {
        const day = addDays(first, index * 7);
        const booked = await request(app.getHttpServer())
          .post('/api/hr/leave')
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .send({
            employeeId: techEmployeeId,
            startOn: day,
            endOn: addDays(day, 2),
            note: 'privat',
            leaveType,
          })
          .expect(201);
        ids.push(booked.body.id);
      }

      const list = async (token: string) => {
        const response = await request(app.getHttpServer())
          .get(`/api/hr/leave?from=${first}&to=${last}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        return (
          response.body as Array<{
            id: string;
            leaveType: string;
            note: string | null;
            createdByUserId: string | null;
          }>
        ).filter((row) => ids.includes(row.id));
      };

      const salesRows = await list(salesAuthToken);
      expect(salesRows).toHaveLength(types.length);
      for (const row of salesRows) {
        expect(row).toMatchObject({
          leaveType: 'ABSENT',
          note: null,
          createdByUserId: null,
        });
      }
      const ownerRows = await list(ownerAuthToken);
      expect(ownerRows.map((row) => row.leaveType).sort()).toEqual(
        [...types].sort(),
      );
    });

    it.each([
      ['SALES', () => salesAuthToken],
      ['TECH', () => techAuthToken],
    ])(
      'POST /api/hr/leave with leaveType SICK returns 403 for %s and books nothing (AUT-1433)',
      async (_role, token) => {
        const start = addDays(bookingStart, 140);
        await request(app.getHttpServer())
          .post('/api/hr/leave')
          .set('Authorization', `Bearer ${token()}`)
          .send({
            employeeId: deskEmployeeId,
            startOn: start,
            endOn: start,
            leaveType: 'SICK',
          })
          .expect(403);

        const rows = await request(app.getHttpServer())
          .get(`/api/hr/leave?from=${start}&to=${start}`)
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);
        expect(rows.body).toEqual([]);
      },
    );

    it('rejects an unknown leaveType with 400 (AUT-1433)', async () => {
      await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: deskEmployeeId,
          startOn: bookingStart,
          endOn: bookingStart,
          leaveType: 'HOLIDAY',
        })
        .expect(400);
    });

    it('OWNER gets LEAVE_OVERLAP with the booked period from POST /api/hr/leave', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: deskEmployeeId,
          startOn: addDays(deskBookingStart, 1),
          endOn: addDays(deskBookingStart, 3),
        })
        .expect(409);

      expect(res.body.code).toBe('LEAVE_OVERLAP');
      expect(res.body.startOn).toBe(deskBookingStart);
      expect(res.body.endOn).toBe(deskBookingEnd);
    });

    it('OWNER gets LEAVE_END_BEFORE_START from POST /api/hr/leave', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: deskEmployeeId,
          startOn: addDays(deskBookingStart, 10),
          endOn: addDays(deskBookingStart, 8),
        })
        .expect(400);

      expect(res.body.code).toBe('LEAVE_END_BEFORE_START');
    });

    it('OWNER gets LEAVE_BEFORE_HIRE_DATE from POST /api/hr/leave for a start before the hire date', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: deskEmployeeId,
          startOn: dayBeforeHire(3),
          endOn: dayBeforeHire(2),
        })
        .expect(400);

      expect(res.body.code).toBe('LEAVE_BEFORE_HIRE_DATE');
      expect(res.body.hiredOn).toBe(dayBeforeHire(0));
    });

    describe('LEAVE_NO_WORK_SCHEDULE and LEAVE_CANCELLED_NOT_EDITABLE (AUT-2392)', () => {
      let noScheduleEmployeeId: string;
      let noScheduleAuthToken: string;
      const noScheduleDate = addDays(bookingStart, 7);

      /** Moves the only schedule version behind the booked days: nothing covers them. */
      const startScheduleAfterBooking = (employeeId: string) =>
        runWithTenantContext(tenantId, () =>
          basePrisma.employeeWorkSchedule.updateMany({
            where: { tenant_id: tenantId, employee_id: employeeId },
            data: {
              effective_from: new Date(
                `${addDays(noScheduleDate, 14)}T00:00:00.000Z`,
              ),
            },
          }),
        );

      beforeAll(async () => {
        const authService = app.get<AuthService>(AuthService);
        await runWithTenantContext(tenantId, async () => {
          const firebaseUid = `e2e-noschedule-leave-${Date.now()}`;
          const user = await basePrisma.user.create({
            data: {
              firebaseUid,
              email: `e2e-noschedule-leave-${Date.now()}@test.local`,
            },
          });
          await seedTestTenantMember(basePrisma, {
            tenantId,
            userId: user.id,
            role: 'TECH',
          });
          noScheduleAuthToken = authService.createTestToken({
            sub: firebaseUid,
            email: user.email,
            tenantId,
            role: 'TECH',
          });
          const employee = await seedTestEmployee(basePrisma, {
            tenantId,
            name: 'No Schedule Mechanic',
            role: 'MECHANIC',
            userId: user.id,
            hiredOn: new Date(`${dayBeforeHire(0)}T00:00:00.000Z`),
          });
          noScheduleEmployeeId = employee.id;
        });
        await startScheduleAfterBooking(noScheduleEmployeeId);
      });

      it('POST /api/hr/leave returns LEAVE_NO_WORK_SCHEDULE with the date', async () => {
        const res = await request(app.getHttpServer())
          .post('/api/hr/leave')
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .send({
            employeeId: noScheduleEmployeeId,
            startOn: noScheduleDate,
            endOn: addDays(noScheduleDate, 1),
          })
          .expect(400);

        expect(res.body.code).toBe('LEAVE_NO_WORK_SCHEDULE');
        expect(res.body.date).toBe(noScheduleDate);
      });

      it('POST /api/hr/me/leave returns LEAVE_NO_WORK_SCHEDULE with the date', async () => {
        const res = await request(app.getHttpServer())
          .post('/api/hr/me/leave')
          .set('Authorization', `Bearer ${noScheduleAuthToken}`)
          .send({
            startOn: noScheduleDate,
            endOn: addDays(noScheduleDate, 1),
          })
          .expect(400);

        expect(res.body.code).toBe('LEAVE_NO_WORK_SCHEDULE');
        expect(res.body.date).toBe(noScheduleDate);
      });

      it('PATCH /api/hr/leave/:id returns LEAVE_NO_WORK_SCHEDULE with the date', async () => {
        const employee = await runWithTenantContext(tenantId, () =>
          seedTestEmployee(basePrisma, {
            tenantId,
            name: 'Patch No Schedule Mechanic',
            role: 'MECHANIC',
            hiredOn: new Date(`${dayBeforeHire(0)}T00:00:00.000Z`),
          }),
        );
        const booked = await request(app.getHttpServer())
          .post('/api/hr/leave')
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .send({
            employeeId: employee.id,
            startOn: bookingStart,
            endOn: bookingStart,
          })
          .expect(201);
        await startScheduleAfterBooking(employee.id);

        const res = await request(app.getHttpServer())
          .patch(`/api/hr/leave/${booked.body.id}`)
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .send({ endOn: addDays(bookingStart, 1) })
          .expect(400);

        expect(res.body.code).toBe('LEAVE_NO_WORK_SCHEDULE');
        expect(res.body.date).toBe(bookingStart);
      });

      it('PATCH /api/hr/leave/:id on a cancelled booking returns LEAVE_CANCELLED_NOT_EDITABLE', async () => {
        const booked = await request(app.getHttpServer())
          .post('/api/hr/leave')
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .send({
            employeeId: deskEmployeeId,
            startOn: addDays(bookingStart, 150),
            endOn: addDays(bookingStart, 150),
          })
          .expect(201);
        await request(app.getHttpServer())
          .post(`/api/hr/leave/${booked.body.id}/cancel`)
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .expect(200);

        const res = await request(app.getHttpServer())
          .patch(`/api/hr/leave/${booked.body.id}`)
          .set('Authorization', `Bearer ${ownerAuthToken}`)
          .send({ endOn: addDays(bookingStart, 151) })
          .expect(400);

        expect(res.body.code).toBe('LEAVE_CANCELLED_NOT_EDITABLE');
      });
    });

    it('OWNER gets LEAVE_OVERLAP from PATCH /api/hr/leave/:id when the range hits another booking', async () => {
      const other = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          employeeId: deskEmployeeId,
          startOn: addDays(deskBookingStart, 35),
          endOn: addDays(deskBookingStart, 35),
        })
        .expect(201);

      const res = await request(app.getHttpServer())
        .patch(`/api/hr/leave/${deskBookingId}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          startOn: addDays(deskBookingStart, 35),
          endOn: addDays(deskBookingStart, 35),
        })
        .expect(409);

      expect(res.body.code).toBe('LEAVE_OVERLAP');
      expect(res.body.startOn).toBe(addDays(deskBookingStart, 35));
      expect(res.body.endOn).toBe(addDays(deskBookingStart, 35));

      await request(app.getHttpServer())
        .post(`/api/hr/leave/${other.body.id}/cancel`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
    });

    it('OWNER can patch leave balance and sync current year allowance to employee', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/hr/employees/${deskEmployeeId}/leave-balance`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({
          year: currentYear,
          allowanceMinutes: HR_TEST_ALLOWANCE_30_MINUTES,
          carryoverMinutes: HR_TEST_CARRYOVER_5_MINUTES,
        })
        .expect(200);

      expect(res.body.allowanceMinutes).toBe(HR_TEST_ALLOWANCE_30_MINUTES);
      expect(res.body.carryoverMinutes).toBe(HR_TEST_CARRYOVER_5_MINUTES);

      const empRes = await request(app.getHttpServer())
        .get(`/api/employees/${deskEmployeeId}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);

      expect(empRes.body.annualLeaveMinutes).toBe(HR_TEST_ALLOWANCE_30_MINUTES);
      expect(empRes.body.carryoverMinutes).toBe(HR_TEST_CARRYOVER_5_MINUTES);
      expect(empRes.body.leaveBalanceYear).toBe(currentYear);
    });

    it('GET /api/hr/leave/preview for another employee works for OWNER and returns 403 for SALES', async () => {
      const query = `employeeId=${deskEmployeeId}&startOn=${addDays(bookingStart, 7)}&endOn=${addDays(bookingStart, 11)}`;
      const res = await request(app.getHttpServer())
        .get(`/api/hr/leave/preview?${query}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);

      expect(res.body.minutesCharged).toBe(HR_TEST_WEEK_LEAVE_MINUTES);
      expect(res.body.workdays).toBe(5);
      expect(res.body.parts[0].remainingAfterMinutes).toBe(
        res.body.parts[0].remainingBeforeMinutes - HR_TEST_WEEK_LEAVE_MINUTES,
      );

      await request(app.getHttpServer())
        .get(`/api/hr/leave/preview?${query}`)
        .set('Authorization', `Bearer ${salesAuthToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .get(`/api/hr/leave/preview?${query}`)
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(403);
    });

    it('GET /api/hr/leave/preview returns 404 for an employee outside the tenant', async () => {
      await request(app.getHttpServer())
        .get(
          `/api/hr/leave/preview?employeeId=00000000-0000-4000-8000-000000000000&startOn=${bookingStart}&endOn=${addDays(bookingStart, 4)}`,
        )
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(404);
    });

    it('GET /api/hr/leave is accessible by SALES and OWNER, but returns 403 for TECH', async () => {
      await request(app.getHttpServer())
        .get('/api/hr/leave?from=2026-09-01&to=2026-09-30')
        .set('Authorization', `Bearer ${techAuthToken}`)
        .expect(403);

      const salesRes = await request(app.getHttpServer())
        .get('/api/hr/leave?from=2026-09-01&to=2026-09-30')
        .set('Authorization', `Bearer ${salesAuthToken}`)
        .expect(200);

      expect(Array.isArray(salesRes.body)).toBe(true);
      expect(salesRes.body.length).toBeGreaterThanOrEqual(1);
      expect(salesRes.body[0].employee).toBeDefined();

      const ownerRes = await request(app.getHttpServer())
        .get('/api/hr/leave?from=2026-09-01&to=2026-09-30')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);

      expect(Array.isArray(ownerRes.body)).toBe(true);
    });
  });

  describe('Sick during booked vacation (AUT-3088)', () => {
    // Monday to Thursday of a week that nothing else in this suite books.
    const monday = addDays(bookingStart, 70);
    const day = (offset: number) => addDays(monday, offset);

    async function seedVacationer(name: string, annualLeaveMinutes?: number) {
      const employee = await runWithTenantContext(tenantId, () =>
        seedTestEmployee(basePrisma, {
          tenantId,
          name,
          role: 'MECHANIC',
          annualLeaveMinutes,
          hiredOn: new Date(Date.UTC(currentYear, 0, 1)),
        }),
      );
      const vacation = await book(employee.id, day(0), day(3)).expect(201);
      return { employeeId: employee.id, vacation: vacation.body };
    }

    function book(
      employeeId: string,
      startOn: string,
      endOn: string,
      leaveType = 'VACATION',
    ) {
      return request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({ employeeId, startOn, endOn, leaveType });
    }

    function interrupt(body: object, token = ownerAuthToken) {
      return request(app.getHttpServer())
        .post('/api/hr/leave/sick-interruption')
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    }

    function undo(body: object, token = ownerAuthToken) {
      return request(app.getHttpServer())
        .post('/api/hr/leave/sick-interruption/undo')
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    }

    async function activeLeave(employeeId: string) {
      const rows = await runWithTenantContext(tenantId, () =>
        basePrisma.leaveRequest.findMany({
          where: {
            tenant_id: tenantId,
            employee_id: employeeId,
            status: 'BOOKED',
          },
          orderBy: [{ start_on: 'asc' }, { leave_type: 'asc' }],
        }),
      );
      return rows.map((row) => ({
        type: row.leave_type,
        startOn: row.start_on.toISOString().slice(0, 10),
        endOn: row.end_on.toISOString().slice(0, 10),
        minutes: row.minutes_charged,
      }));
    }

    it('splits the vacation, books the sick leave and gives the sick days back', async () => {
      const { employeeId, vacation } = await seedVacationer('Sick Credited');
      const perDay = vacation.minutesCharged / 4;

      const res = await interrupt({
        employeeId,
        startOn: day(1),
        endOn: day(2),
        creditVacation: true,
      }).expect(201);

      expect(res.body.creditedMinutes).toBe(2 * perDay);
      expect(await activeLeave(employeeId)).toEqual([
        { type: 'VACATION', startOn: day(0), endOn: day(0), minutes: perDay },
        { type: 'SICK', startOn: day(1), endOn: day(2), minutes: 2 * perDay },
        { type: 'VACATION', startOn: day(3), endOn: day(3), minutes: perDay },
      ]);
    });

    async function editNote(id: string) {
      await request(app.getHttpServer())
        .patch(`/api/hr/leave/${id}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({ note: 'checked' })
        .expect(200);
    }

    it('keeps the vacation charged when the credit is declined, and both stay editable', async () => {
      const { employeeId, vacation } = await seedVacationer('Sick Declined');

      const res = await interrupt({
        employeeId,
        startOn: day(1),
        endOn: day(2),
        creditVacation: false,
      }).expect(201);

      expect(res.body.creditedMinutes).toBe(0);
      expect((await activeLeave(employeeId)).map((row) => row.type)).toEqual([
        'VACATION',
        'SICK',
      ]);
      await editNote(vacation.id);
      await editNote(res.body.sickLeave.id);
    });

    it('refuses a type change that would book the vacation days twice', async () => {
      const { employeeId } = await seedVacationer('Sick Retyped');
      const res = await interrupt({
        employeeId,
        startOn: day(1),
        endOn: day(2),
        creditVacation: false,
      }).expect(201);
      const before = await activeLeave(employeeId);

      const patched = await request(app.getHttpServer())
        .patch(`/api/hr/leave/${res.body.sickLeave.id}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({ leaveType: 'VACATION' })
        .expect(409);

      expect(patched.body.code).toBe('LEAVE_OVERLAP');
      expect(await activeLeave(employeeId)).toEqual(before);
    });

    it('keeps both editable when the sick leave runs past the vacation', async () => {
      const { employeeId, vacation } = await seedVacationer('Sick Past End');

      const res = await interrupt({
        employeeId,
        startOn: day(2),
        endOn: day(4),
        creditVacation: false,
      }).expect(201);

      await editNote(vacation.id);
      await editNote(res.body.sickLeave.id);
    });

    it('undoes a second sick leave while an earlier uncredited one stays in the vacation', async () => {
      const { employeeId } = await seedVacationer('Sick Twice');
      await interrupt({
        employeeId,
        startOn: day(1),
        endOn: day(1),
        creditVacation: false,
      }).expect(201);
      const before = await activeLeave(employeeId);
      const second = await interrupt({
        employeeId,
        startOn: day(2),
        endOn: day(3),
        creditVacation: true,
      }).expect(201);

      await undo(second.body.undo).expect(204);

      expect(await activeLeave(employeeId)).toEqual(before);
    });

    it('keeps the vacation booked when the sick leave cannot be written', async () => {
      const { employeeId } = await seedVacationer('Sick Insert Fails');
      const before = await activeLeave(employeeId);
      // Fails the last write of the booking, after the vacation was cancelled and its parts were created.
      await basePrisma.$executeRawUnsafe(`
        CREATE FUNCTION aut3088_reject_sick() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.leave_type = 'SICK' AND NEW.employee_id::text = '${employeeId}' THEN
            RAISE EXCEPTION 'aut3088 sick insert rejected';
          END IF;
          RETURN NEW;
        END $$
      `);
      await basePrisma.$executeRawUnsafe(`
        CREATE TRIGGER aut3088_reject_sick BEFORE INSERT ON leave_requests
        FOR EACH ROW EXECUTE FUNCTION aut3088_reject_sick()
      `);
      try {
        await interrupt({
          employeeId,
          startOn: day(1),
          endOn: day(2),
          creditVacation: true,
        }).expect(500);
      } finally {
        await basePrisma.$executeRawUnsafe(
          'DROP TRIGGER aut3088_reject_sick ON leave_requests',
        );
        await basePrisma.$executeRawUnsafe(
          'DROP FUNCTION aut3088_reject_sick()',
        );
      }

      expect(await activeLeave(employeeId)).toEqual(before);
      const rows = await runWithTenantContext(tenantId, () =>
        basePrisma.leaveRequest.count({
          where: { tenant_id: tenantId, employee_id: employeeId },
        }),
      );
      expect(rows).toBe(1);
    });

    it('undo restores the booking as it was', async () => {
      const { employeeId } = await seedVacationer('Sick Undone');
      const before = await activeLeave(employeeId);
      const res = await interrupt({
        employeeId,
        startOn: day(1),
        endOn: day(2),
        creditVacation: true,
      }).expect(201);

      await undo(res.body.undo).expect(204);

      expect(await activeLeave(employeeId)).toEqual(before);
      const repeated = await undo(res.body.undo).expect(409);
      expect(repeated.body.code).toBe('LEAVE_SICK_UNDO_NOT_POSSIBLE');
    });

    it('changes nothing when a part fails', async () => {
      // Allowance for exactly the four vacation days.
      const week = HR_TEST_WEEK_LEAVE_MINUTES;
      const { employeeId } = await seedVacationer('Sick Rollback', week);
      const res = await interrupt({
        employeeId,
        startOn: day(1),
        endOn: day(2),
        creditVacation: true,
      }).expect(201);
      // The credited days are used elsewhere: restoring the vacation no longer fits.
      await book(employeeId, day(7), day(9)).expect(201);
      const before = await activeLeave(employeeId);

      const failed = await undo(res.body.undo).expect(409);

      expect(failed.body.code).toBe('LEAVE_INSUFFICIENT_BALANCE');
      expect(await activeLeave(employeeId)).toEqual(before);
    });

    it('rejects a period without vacation and another absence, writing nothing', async () => {
      const { employeeId } = await seedVacationer('Sick Rejected');
      await book(employeeId, day(4), day(4), 'SPECIAL').expect(201);
      const before = await activeLeave(employeeId);

      const none = await interrupt({
        employeeId,
        startOn: day(14),
        endOn: day(15),
        creditVacation: true,
      }).expect(409);
      expect(none.body.code).toBe('LEAVE_SICK_NO_VACATION');

      const other = await interrupt({
        employeeId,
        startOn: day(3),
        endOn: day(4),
        creditVacation: true,
      }).expect(409);
      expect(other.body.code).toBe('LEAVE_OVERLAP');
      expect(await activeLeave(employeeId)).toEqual(before);
    });

    it('is forbidden for SALES and TECH (403) and unknown for a foreign employee (404)', async () => {
      const body = {
        employeeId: deskEmployeeId,
        startOn: day(1),
        endOn: day(2),
        creditVacation: true,
      };
      const undoBody = {
        sickLeaveIds: [deskEmployeeId],
        replacedLeaveIds: [],
        createdLeaveIds: [],
      };
      for (const token of [salesAuthToken, techAuthToken]) {
        await interrupt(body, token).expect(403);
        await undo(undoBody, token).expect(403);
      }
      await interrupt({
        ...body,
        employeeId: '00000000-0000-4000-8000-000000000000',
      }).expect(404);
      await undo(undoBody).expect(404);
    });
  });

  describe('Concurrent leave bookings (/api/hr/me/leave)', () => {
    async function seedSelfServiceEmployee(
      label: string,
      annualLeaveMinutes: number,
    ): Promise<string> {
      const authService = app.get<AuthService>(AuthService);
      const firebaseUid = `e2e-${label}-${Date.now()}`;
      return runWithTenantContext(tenantId, async () => {
        const user = await basePrisma.user.create({
          data: {
            firebaseUid,
            email: `e2e-${label}-${Date.now()}@test.local`,
          },
        });
        await seedTestTenantMember(basePrisma, {
          tenantId,
          userId: user.id,
          role: 'TECH',
        });
        await seedTestEmployee(basePrisma, {
          tenantId,
          name: `Concurrent ${label}`,
          role: 'MECHANIC',
          userId: user.id,
          annualLeaveMinutes,
          hiredOn: new Date(Date.UTC(currentYear, 0, 1)),
        });
        return authService.createTestToken({
          sub: firebaseUid,
          email: user.email,
          tenantId,
          role: 'TECH',
        });
      });
    }

    function postMyLeave(token: string, startOn: string, endOn: string) {
      return request(app.getHttpServer())
        .post('/api/hr/me/leave')
        .set('Authorization', `Bearer ${token}`)
        .send({ startOn, endOn });
    }

    it('two parallel identical bookings create exactly one booking (201 + 409 LEAVE_OVERLAP)', async () => {
      const token = await seedSelfServiceEmployee(
        'parallel-overlap',
        HR_TEST_ANNUAL_LEAVE_MINUTES,
      );
      const endOn = addDays(bookingStart, 4);

      const results = await Promise.all([
        postMyLeave(token, bookingStart, endOn),
        postMyLeave(token, bookingStart, endOn),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const conflict = results.find((r) => r.status === 409);
      expect(conflict?.body.code).toBe('LEAVE_OVERLAP');

      const mine = await request(app.getHttpServer())
        .get(`/api/hr/me/leave?year=${bookingYear}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(mine.body.bookings).toHaveLength(1);
      expect(mine.body.remainingMinutes).toBe(
        HR_TEST_ANNUAL_LEAVE_MINUTES - HR_TEST_WEEK_LEAVE_MINUTES,
      );
    });

    it('two parallel bookings exceeding the balance together create one booking (201 + 409 LEAVE_INSUFFICIENT_BALANCE)', async () => {
      const token = await seedSelfServiceEmployee(
        'parallel-balance',
        HR_TEST_WEEK_LEAVE_MINUTES,
      );

      const results = await Promise.all([
        postMyLeave(token, bookingStart, addDays(bookingStart, 4)),
        postMyLeave(token, addDays(bookingStart, 7), addDays(bookingStart, 11)),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const conflict = results.find((r) => r.status === 409);
      expect(conflict?.body.code).toBe('LEAVE_INSUFFICIENT_BALANCE');

      const mine = await request(app.getHttpServer())
        .get(`/api/hr/me/leave?year=${bookingYear}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(mine.body.bookings).toHaveLength(1);
      expect(mine.body.remainingMinutes).toBe(0);
    });
  });

  describe('Allowance edit after a work schedule change (AUT-3041)', () => {
    const annualMinutes = 5647;
    const storedMinutes = 8347;

    /** State after 5 x 8.5 h became 5 x 4 h with 5100 min booked before: stored allowance and default differ. */
    async function seedConvertedEmployee(name: string): Promise<string> {
      return runWithTenantContext(tenantId, async () => {
        const employee = await seedTestEmployee(basePrisma, {
          tenantId,
          name,
          role: 'MECHANIC',
          annualLeaveMinutes: annualMinutes,
          hiredOn: new Date(Date.UTC(currentYear - 1, 0, 1)),
        });
        await basePrisma.employeeLeaveBalance.upsert({
          where: {
            tenant_id_employee_id_year: {
              tenant_id: tenantId,
              employee_id: employee.id,
              year: currentYear,
            },
          },
          create: {
            tenant_id: tenantId,
            employee_id: employee.id,
            year: currentYear,
            allowance_minutes: storedMinutes,
            carryover_minutes: 0,
          },
          update: { allowance_minutes: storedMinutes, carryover_minutes: 0 },
        });
        await basePrisma.leaveRequest.create({
          data: {
            tenant_id: tenantId,
            employee_id: employee.id,
            start_on: new Date(Date.UTC(currentYear, 0, 1)),
            end_on: new Date(Date.UTC(currentYear, 0, 14)),
            minutes_charged: 5100,
          },
        });
        return employee.id;
      });
    }

    const patchEmployee = (id: string, annualLeaveMinutes: number) =>
      request(app.getHttpServer())
        .patch(`/api/employees/${id}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({ annualLeaveMinutes });

    const patchBalance = (id: string, allowanceMinutes: number) =>
      request(app.getHttpServer())
        .patch(`/api/hr/employees/${id}/leave-balance`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .send({ year: currentYear, allowanceMinutes });

    it('changes the remaining leave only by the difference in both write paths', async () => {
      const id = await seedConvertedEmployee('Converted Sequential');

      const viaEmployee = await patchEmployee(id, 6000).expect(200);
      expect(viaEmployee.body.annualLeaveMinutes).toBe(6000);
      expect(viaEmployee.body.remainingLeaveMinutes).toBe(3600);

      const viaBalance = await patchBalance(id, 6240).expect(200);
      expect(viaBalance.body.remainingMinutes).toBe(3840);
    });

    it('keeps parallel edits through both paths consistent', async () => {
      const id = await seedConvertedEmployee('Converted Parallel');

      const responses = await Promise.all([
        patchEmployee(id, 6000),
        patchBalance(id, 6240),
        patchEmployee(id, 5760),
        patchBalance(id, 5880),
      ]);
      expect(responses.map((res) => res.status)).toEqual([200, 200, 200, 200]);

      const { body } = await request(app.getHttpServer())
        .get(`/api/employees/${id}`)
        .set('Authorization', `Bearer ${ownerAuthToken}`)
        .expect(200);
      // Whichever edit came last: the minutes booked at the old workday stay on top exactly once.
      expect(body.entitledLeaveMinutes - body.annualLeaveMinutes).toBe(
        storedMinutes - annualMinutes,
      );
    });
  });

  describe('Per-site holidays and opening hours (AUT-3081)', () => {
    let wienSiteId: string;
    let grazSiteId: string;
    let adminBothToken: string;
    let adminWienToken: string;
    let wienEmployeeId: string;
    let switchingEmployeeId: string;

    const weekMon = addDays(bookingStart, 70);
    const weekTue = addDays(weekMon, 1);
    const weekWed = addDays(weekMon, 2);
    const weekThu = addDays(weekMon, 3);
    const weekFri = addDays(weekMon, 4);

    function scheduleDays510() {
      return Array.from({ length: 7 }, (_, index) => {
        const weekday = index + 1;
        const isWorking = weekday <= 5;
        return {
          weekday,
          is_working: isWorking,
          start_time: isWorking ? '08:00' : null,
          end_time: isWorking ? '17:00' : null,
          break_minutes: isWorking ? 30 : 0,
        };
      });
    }

    beforeAll(async () => {
      const authService = app.get<AuthService>(AuthService);

      await runWithTenantContext(tenantId, async () => {
        const legalEntity = await basePrisma.legalEntity.findFirstOrThrow({
          where: { tenant_id: tenantId },
        });

        const wienSite = await basePrisma.site.create({
          data: {
            tenant_id: tenantId,
            legal_entity_id: legalEntity.id,
            code: 'WIEN',
            name: 'Wien',
            timezone: VIENNA_TIMEZONE,
            slot_minutes: 30,
            holiday_country_iso: 'AT',
            is_active: true,
          },
        });
        wienSiteId = wienSite.id;

        const grazSite = await basePrisma.site.create({
          data: {
            tenant_id: tenantId,
            legal_entity_id: legalEntity.id,
            code: 'GRAZ',
            name: 'Graz',
            timezone: VIENNA_TIMEZONE,
            slot_minutes: 30,
            holiday_country_iso: 'AT',
            is_active: true,
          },
        });
        grazSiteId = grazSite.id;

        for (const siteId of [wienSiteId, grazSiteId]) {
          await basePrisma.workshopOpeningHour.createMany({
            data: Array.from({ length: 7 }, (_, index) => {
              const weekday = index + 1;
              return {
                tenant_id: tenantId,
                site_id: siteId,
                weekday,
                is_closed: weekday > 5,
                open_time: '07:30',
                close_time: '17:00',
              };
            }),
          });
        }

        // Monday closed only in Graz; Tuesday closed only in Wien; Thursday closed only in Graz.
        await basePrisma.workshopHoliday.createMany({
          data: [
            {
              tenant_id: tenantId,
              site_id: grazSiteId,
              name: 'Graz Montag Schließtag',
              observed_on: new Date(`${weekMon}T00:00:00.000Z`),
              repeats_annually: false,
              is_closed: true,
            },
            {
              tenant_id: tenantId,
              site_id: wienSiteId,
              name: 'Wien Dienstag Schließtag',
              observed_on: new Date(`${weekTue}T00:00:00.000Z`),
              repeats_annually: false,
              is_closed: true,
            },
            {
              tenant_id: tenantId,
              site_id: grazSiteId,
              name: 'Graz Donnerstag Schließtag',
              observed_on: new Date(`${weekThu}T00:00:00.000Z`),
              repeats_annually: false,
              is_closed: true,
            },
          ],
        });

        const seedAdmin = async (
          label: string,
          siteIds: string[],
        ): Promise<string> => {
          const uid = `e2e-site-${label}-${Date.now()}`;
          const user = await basePrisma.user.create({
            data: {
              firebaseUid: uid,
              email: `${uid}@test.local`,
            },
          });
          await seedTestTenantMember(basePrisma, {
            tenantId,
            userId: user.id,
            role: 'ADMIN',
          });
          await basePrisma.siteMembership.createMany({
            data: siteIds.map((siteId) => ({
              tenant_id: tenantId,
              user_id: user.id,
              site_id: siteId,
              is_active: true,
            })),
          });
          return authService.createTestToken({
            sub: uid,
            email: user.email,
            tenantId,
            role: 'ADMIN',
          });
        };

        adminBothToken = await seedAdmin('both', [wienSiteId, grazSiteId]);
        adminWienToken = await seedAdmin('wien', [wienSiteId]);

        const wienEmployee = await seedTestEmployee(basePrisma, {
          tenantId,
          name: 'Wien Mitarbeiter',
          role: 'MECHANIC',
          annualLeaveMinutes: 30000,
          hiredOn: new Date(Date.UTC(currentYear, 0, 1)),
        });
        wienEmployeeId = wienEmployee.id;

        const switchingEmployee = await seedTestEmployee(basePrisma, {
          tenantId,
          name: 'Standortwechsel Mitarbeiter',
          role: 'MECHANIC',
          annualLeaveMinutes: 30000,
          hiredOn: new Date(Date.UTC(currentYear, 0, 1)),
        });
        switchingEmployeeId = switchingEmployee.id;

        // seedTestEmployee creates a default schedule with site_id = null on hiredOn;
        // replace those defaults with the site-specific schedules for this suite.
        await basePrisma.employeeWorkSchedule.deleteMany({
          where: {
            tenant_id: tenantId,
            employee_id: { in: [wienEmployeeId, switchingEmployeeId] },
          },
        });

        await basePrisma.employeeWorkSchedule.create({
          data: {
            tenant_id: tenantId,
            employee_id: wienEmployeeId,
            site_id: wienSiteId,
            effective_from: new Date(Date.UTC(currentYear, 0, 1)),
            days: { create: scheduleDays510() },
          },
        });

        await basePrisma.employeeWorkSchedule.create({
          data: {
            tenant_id: tenantId,
            employee_id: switchingEmployeeId,
            site_id: wienSiteId,
            effective_from: new Date(Date.UTC(currentYear, 0, 1)),
            days: { create: scheduleDays510() },
          },
        });
        await basePrisma.employeeWorkSchedule.create({
          data: {
            tenant_id: tenantId,
            employee_id: switchingEmployeeId,
            site_id: grazSiteId,
            effective_from: new Date(`${weekWed}T00:00:00.000Z`),
            days: { create: scheduleDays510() },
          },
        });
      });
    });

    it('lists open orders that started before, run at another site or fall into week 10 (AUT-3105)', async () => {
      const at = (offsetDays: number, time: string) =>
        new Date(`${addDays(weekMon, offsetDays)}T${time}:00.000Z`);
      await runWithTenantContext(tenantId, async () => {
        const customer = await basePrisma.customer.create({
          data: {
            tenant_id: tenantId,
            first_name: 'Planned',
            last_name: 'Orders',
          },
        });
        const vehicle = await basePrisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: customer.id,
            make: 'VW',
            model: 'Golf',
            year: 2020,
          },
        });
        const order = (
          orderNumber: string,
          siteId: string,
          fromDay: number,
          toDay: number,
          status: 'SCHEDULED' | 'CANCELLED' = 'SCHEDULED',
        ) =>
          basePrisma.workshopOrder.create({
            data: {
              tenant_id: tenantId,
              order_number: orderNumber,
              customer_id: customer.id,
              vehicle_id: vehicle.id,
              site_id: siteId,
              mechanic_id: techEmployeeId,
              odometer: 1000,
              fuel_level: 50,
              status,
              scheduled_start_at: at(fromDay, '07:00'),
              scheduled_end_at: at(toDay, '10:00'),
            },
          });
        await order('WO-3105-BEFORE', wienSiteId, -3, 1);
        await order('WO-3105-GRAZ', grazSiteId, 1, 1);
        await order('WO-3105-WEEK10', wienSiteId, 64, 64);
        await order('WO-3105-ENDED', wienSiteId, -4, -3);
        await order('WO-3105-AFTER', wienSiteId, 70, 70);
        await order('WO-3105-CANCELLED', wienSiteId, 2, 2, 'CANCELLED');
        const techUser = await basePrisma.employee.findFirstOrThrow({
          where: { id: techEmployeeId, tenant_id: tenantId },
          select: { user_id: true },
        });
        await basePrisma.siteMembership.createMany({
          data: [wienSiteId, grazSiteId].map((siteId) => ({
            tenant_id: tenantId,
            user_id: techUser.user_id!,
            site_id: siteId,
            is_active: true,
          })),
          skipDuplicates: true,
        });
      });

      const range = `startOn=${weekMon}&endOn=${addDays(weekMon, 68)}`;
      const numbers = async (token: string, query: string) => {
        const response = await request(app.getHttpServer())
          .get(`/api/hr/leave/planned-orders?${query}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        return response.body.orders.map(
          (o: { orderNumber: string; siteName: string }) =>
            `${o.orderNumber}@${o.siteName}`,
        );
      };
      const all = [
        'WO-3105-BEFORE@Wien',
        'WO-3105-GRAZ@Graz',
        'WO-3105-WEEK10@Wien',
      ];

      await expect(
        numbers(adminBothToken, `employeeId=${techEmployeeId}&${range}`),
      ).resolves.toEqual(all);
      // A site without membership stays invisible.
      await expect(
        numbers(adminWienToken, `employeeId=${techEmployeeId}&${range}`),
      ).resolves.toEqual([all[0], all[2]]);
      // The mechanic sees the own orders.
      await expect(numbers(techAuthToken, range)).resolves.toEqual(all);
      for (const token of [techAuthToken, salesAuthToken]) {
        await request(app.getHttpServer())
          .get(
            `/api/hr/leave/planned-orders?employeeId=${wienEmployeeId}&${range}`,
          )
          .set('Authorization', `Bearer ${token}`)
          .expect(403);
      }
    });

    it('preview, booking, update and recalculation ignore Graz holidays for a Vienna employee regardless of booker sites', async () => {
      const previewQuery = `employeeId=${wienEmployeeId}&startOn=${weekMon}&endOn=${weekFri}`;

      const [previewBoth, previewWien] = await Promise.all([
        request(app.getHttpServer())
          .get(`/api/hr/leave/preview?${previewQuery}`)
          .set('Authorization', `Bearer ${adminBothToken}`)
          .expect(200),
        request(app.getHttpServer())
          .get(`/api/hr/leave/preview?${previewQuery}`)
          .set('Authorization', `Bearer ${adminWienToken}`)
          .expect(200),
      ]);

      expect(previewBoth.body.workdays).toBe(4);
      expect(previewBoth.body.minutesCharged).toBe(4 * 510);
      expect(previewWien.body.workdays).toBe(4);
      expect(previewWien.body.minutesCharged).toBe(4 * 510);

      const created = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${adminBothToken}`)
        .send({
          employeeId: wienEmployeeId,
          startOn: weekMon,
          endOn: weekFri,
        })
        .expect(201);
      expect(created.body.minutesCharged).toBe(4 * 510);

      const updated = await request(app.getHttpServer())
        .patch(`/api/hr/leave/${created.body.id}`)
        .set('Authorization', `Bearer ${adminBothToken}`)
        .send({ note: 'Wien Urlaub' })
        .expect(200);
      expect(updated.body.minutesCharged).toBe(4 * 510);

      // Adding another Graz holiday on Wednesday must not alter the Vienna employee's booking.
      const recalcService = app.get(HrLeaveRecalcService);
      await runWithTenantContext(tenantId, async () => {
        await basePrisma.workshopHoliday.create({
          data: {
            tenant_id: tenantId,
            site_id: grazSiteId,
            name: 'Graz Mittwoch Schließtag',
            observed_on: new Date(`${weekWed}T00:00:00.000Z`),
            repeats_annually: false,
            is_closed: true,
          },
        });
        const recalc = await recalcService.recalculateActiveLeaves(
          weekMon,
          weekFri,
        );
        expect(recalc.recalculatedLeaves).toBe(0);

        const reloaded = await basePrisma.leaveRequest.findFirst({
          where: { id: created.body.id, tenant_id: tenantId },
        });
        expect(reloaded?.minutes_charged).toBe(4 * 510);
      });
    });

    it('switches site calendar mid-range when employee work schedule site changes', async () => {
      // Mon-Tue on Wien (Tue closed), Wed-Fri on Graz (Wed and Thu closed after previous test)
      const preview = await request(app.getHttpServer())
        .get(
          `/api/hr/leave/preview?employeeId=${switchingEmployeeId}&startOn=${weekMon}&endOn=${weekFri}`,
        )
        .set('Authorization', `Bearer ${adminWienToken}`)
        .expect(200);

      // Mon (Wien, open) + Fri (Graz, open) = 2 workdays
      expect(preview.body.workdays).toBe(2);
      expect(preview.body.minutesCharged).toBe(2 * 510);

      const booked = await request(app.getHttpServer())
        .post('/api/hr/leave')
        .set('Authorization', `Bearer ${adminWienToken}`)
        .send({
          employeeId: switchingEmployeeId,
          startOn: weekMon,
          endOn: weekFri,
        })
        .expect(201);
      expect(booked.body.minutesCharged).toBe(2 * 510);
    });
  });
});
