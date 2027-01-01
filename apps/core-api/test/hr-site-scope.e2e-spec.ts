import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
type Login = 'manager' | 'accounting' | 'sales' | 'allSites';

/** One employee with an entry in every HR list. */
interface Person {
  id: string;
  scheduleId: string;
  clockInId: string;
  bookedLeaveId: string;
  requestedLeaveId: string;
  noticeId: string;
  requestId: string;
  strikeId: string;
}

describe('HR data of the own sites only (AUT-4928, e2e)', () => {
  const dateOnly = (offset: number) => {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  };
  const midnight = (day: string) => new Date(`${day}T00:00:00.000Z`);
  // The same clock as the API (tenant calendar default: Europe/Vienna).
  const currentYear = Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' })
      .format(new Date())
      .slice(0, 4),
  );
  const fromYear = currentYear - 1;
  const day = dateOnly(-30);
  const requestedDay = dateOnly(20);
  const range = `from=${day}&to=${day}`;
  const days = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    isWorking: weekday <= 5,
    startTime: weekday <= 5 ? '07:30' : null,
    endTime: weekday <= 5 ? '17:00' : null,
    breakMinutes: 0,
  }));

  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let mainSiteId: string;
  let grazSiteId: string;
  const tokens = {} as Record<Login, string>;
  /** `self` is the manager: works in Graz, manages the main site only. */
  let main: Person;
  let graz: Person;
  let free: Person;
  let self: Person;

  const inTenant = <T>(work: () => Promise<T>) =>
    runWithTenantContext(tenantId, work);
  const call = (login: Login, method: Method, path: string, body?: object) =>
    request(app.getHttpServer())
      [method](path.startsWith('/') ? path : `/api/hr/${path}`)
      .set('Authorization', `Bearer ${tokens[login]}`)
      .send(body);

  async function login(
    role: 'ADMIN' | 'ACCOUNTING' | 'SALES',
    siteIds: string[],
  ) {
    const uid = `e2e-hr-site-${role}-${siteIds.length}-${Date.now()}`;
    const user = await prisma.user.create({
      data: { firebaseUid: uid, email: `${uid}@test.local` },
    });
    await seedTestTenantMember(prisma, { tenantId, userId: user.id, role });
    await prisma.siteMembership.createMany({
      data: siteIds.map((siteId) => ({
        tenant_id: tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      })),
    });
    const token = app.get(AuthService).createTestToken({
      sub: uid,
      email: user.email,
      tenantId,
      role,
    });
    return { userId: user.id, token };
  }

  async function person(
    name: string,
    siteId: string | null,
    userId?: string,
  ): Promise<Person> {
    const { id } = await seedTestEmployee(prisma, {
      tenantId,
      name,
      role: 'MECHANIC',
      userId,
      annualLeaveMinutes: 12_000,
      hiredOn: new Date(Date.UTC(currentYear - 4, 0, 1)),
    });
    const own = { tenant_id: tenantId, employee_id: id };
    await prisma.employee.updateMany({
      where: { tenant_id: tenantId, id },
      data: { youth_until: midnight(dateOnly(300)) },
    });
    const schedule = await prisma.employeeWorkSchedule.findFirstOrThrow({
      where: own,
    });
    await prisma.employeeWorkSchedule.updateMany({
      where: { ...own, id: schedule.id },
      data: { site_id: siteId },
    });
    // 12.5 hours without a break: also a working time hint.
    const clockIn = await prisma.attendanceEvent.create({
      data: {
        ...own,
        type: 'CLOCK_IN',
        source: 'MANAGER',
        occurred_at: new Date(`${day}T06:00:00Z`),
      },
    });
    await prisma.attendanceEvent.create({
      data: {
        ...own,
        type: 'CLOCK_OUT',
        source: 'MANAGER',
        occurred_at: new Date(`${day}T18:30:00Z`),
      },
    });
    const leave = (on: string, status: 'BOOKED' | 'REQUESTED') =>
      prisma.leaveRequest.create({
        data: {
          ...own,
          start_on: midnight(on),
          end_on: midnight(on),
          status,
          leave_type: status === 'BOOKED' ? 'SICK' : 'VACATION',
          minutes_charged: 480,
        },
      });
    const booked = await leave(day, 'BOOKED');
    const requested = await leave(requestedDay, 'REQUESTED');
    const notice = await prisma.leaveNotice.create({
      data: {
        ...own,
        leave_request_id: booked.id,
        scope: 'MANAGER',
        kind: 'CANCELLED_BY_EMPLOYEE',
        start_on: midnight(day),
        end_on: midnight(day),
      },
    });
    const correction = await prisma.attendanceCorrectionRequest.create({
      data: {
        ...own,
        type: 'CLOCK_IN',
        occurred_at: new Date(`${dateOnly(-31)}T06:00:00Z`),
        reason: 'Vergessen',
      },
    });
    await prisma.employeeLeaveBalance.create({
      data: {
        ...own,
        year: fromYear,
        allowance_minutes: 12_000,
        carryover_minutes: 5_000,
      },
    });
    const strike = await prisma.employeeLeaveForfeiture.create({
      data: {
        ...own,
        year: currentYear,
        origin_year: fromYear,
        minutes: 60,
        reason: 'Verfallen',
      },
    });
    return {
      id,
      scheduleId: schedule.id,
      clockInId: clockIn.id,
      bookedLeaveId: booked.id,
      requestedLeaveId: requested.id,
      noticeId: notice.id,
      requestId: correction.id,
      strikeId: strike.id,
    };
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenantId = (await createTestTenant(prisma, 'hr-site-scope')).tenantId;
    await inTenant(async () => {
      mainSiteId = await resolveTestMainSiteId(prisma, tenantId);
      const { legal_entity_id } = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, id: mainSiteId },
      });
      const site = await prisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id,
          code: 'GRAZ',
          name: 'Graz',
          timezone: 'Europe/Vienna',
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
      });
      grazSiteId = site.id;
      const manager = await login('ADMIN', [mainSiteId]);
      tokens.manager = manager.token;
      tokens.accounting = (await login('ACCOUNTING', [mainSiteId])).token;
      tokens.sales = (await login('SALES', [mainSiteId])).token;
      tokens.allSites = (await login('ADMIN', [mainSiteId, grazSiteId])).token;
      main = await person('Main', mainSiteId);
      graz = await person('Graz', grazSiteId);
      free = await person('No Site', null);
      self = await person('Manager', grazSiteId, manager.userId);
    });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  const REPORTS = [
    `attendance?${range}`,
    `attendance/day-totals?${range}`,
    `attendance/calendar?${range}`,
    'attendance/report-context',
    `attendance/home-sites?day=${day}`,
    `attendance/hints?${range}`,
  ];
  const LISTS = [
    ...REPORTS,
    'attendance/rules',
    'attendance-requests',
    `leave?${range}`,
    'leave/pending',
    'leave/notices',
    `leave/year-end?fromYear=${fromYear}`,
    '/api/employees?ownSites=true&limit=100',
  ];

  /** Which of the four employees the answer names. */
  async function named(login: Login, path: string) {
    const { body } = await call(login, 'get', path).expect(200);
    const text = JSON.stringify(body);
    return Object.entries({ main, graz, free, self })
      .filter(([, { id }]) => text.includes(id))
      .map(([key]) => key);
  }

  it.each(LISTS)(
    'manager of one site: %s leaves out the other site',
    async (path) => {
      await expect(named('manager', path)).resolves.toEqual([
        'main',
        'free',
        'self',
      ]);
    },
  );

  it.each(REPORTS)(
    'accounting of one site: %s leaves out the other site',
    async (path) => {
      await expect(named('accounting', path)).resolves.toEqual([
        'main',
        'free',
      ]);
    },
  );

  it.each([`leave?${range}`, '/api/employees?ownSites=true&limit=100'])(
    'sales of one site: %s leaves out the other site',
    async (path) => {
      await expect(named('sales', path)).resolves.toEqual(['main', 'free']);
    },
  );

  it('the employee administration still lists every site', async () => {
    await expect(named('manager', '/api/employees?limit=100')).resolves.toEqual(
      ['main', 'graz', 'free', 'self'],
    );
  });

  it.each(LISTS)('manager of all sites: %s stays complete', async (path) => {
    await expect(named('allSites', path)).resolves.toEqual([
      'main',
      'graz',
      'free',
      'self',
    ]);
  });

  it.each([
    `attendance?${range}`,
    `attendance/day-totals?${range}`,
    `leave?${range}`,
  ])('asking for one employee of the other site: %s is empty', async (path) => {
    const { body } = await call(
      'manager',
      'get',
      `${path}&employeeId=${graz.id}`,
    ).expect(200);
    expect(body).toEqual([]);
  });

  it.each([
    `me/attendance/events?${range}`,
    `me/attendance/day-totals?${range}`,
    `me/attendance/hints?${range}`,
    `me/leave?year=${day.slice(0, 4)}`,
  ])('own data without access to the own site: %s', async (path) => {
    const { body } = await call('manager', 'get', path).expect(200);
    const text = JSON.stringify(body);
    expect(text).toContain(self.id);
    expect(text).not.toContain(graz.id);
  });

  it('own data is complete: both punches and both leave entries', async () => {
    const events = await call(
      'manager',
      'get',
      `me/attendance/events?${range}`,
    ).expect(200);
    expect(events.body).toHaveLength(2);
    const leave = await Promise.all(
      [...new Set([day.slice(0, 4), requestedDay.slice(0, 4)])].map((year) =>
        call('manager', 'get', `me/leave?year=${year}`).expect(200),
      ),
    );
    const text = JSON.stringify(leave.map(({ body }) => body as object));
    expect(text).toContain(self.bookedLeaveId);
    expect(text).toContain(self.requestedLeaveId);
  });

  const note = { note: 'Nachtrag' };
  const reason = { reason: 'Falsch' };
  type Case = [
    name: string,
    method: Method,
    path: (p: Person) => string,
    body?: (p: Person) => object,
  ];
  const CASES: Case[] = [
    ['clock', 'get', (p) => `attendance/${p.id}/clock`],
    [
      'summary',
      'get',
      (p) => `attendance/summary?employeeId=${p.id}&day=${day}`,
    ],
    ['hints', 'get', (p) => `attendance/hints?${range}&employeeId=${p.id}`],
    [
      'leave preview',
      'get',
      (p) =>
        `leave/preview?employeeId=${p.id}&startOn=${requestedDay}&endOn=${requestedDay}`,
    ],
    [
      'planned orders',
      'get',
      (p) =>
        `leave/planned-orders?employeeId=${p.id}&startOn=${requestedDay}&endOn=${requestedDay}`,
    ],
    ['work schedule', 'get', (p) => `employees/${p.id}/work-schedule`],
    [
      'punch',
      'post',
      () => 'attendance',
      (p) => ({ employeeId: p.id, type: 'CLOCK_IN', ...note }),
    ],
    [
      'shift',
      'post',
      () => 'attendance/shift',
      (p) => ({
        employeeId: p.id,
        clockInAt: `${dateOnly(-40)}T08:00:00.000Z`,
        clockOutAt: `${dateOnly(-40)}T12:00:00.000Z`,
        ...note,
      }),
    ],
    [
      'break',
      'post',
      () => 'attendance/break',
      (p) => ({
        employeeId: p.id,
        startAt: `${day}T10:00:00.000Z`,
        endAt: `${day}T10:30:00.000Z`,
        ...note,
      }),
    ],
    [
      'cancel entry',
      'post',
      (p) => `attendance/${p.clockInId}/cancel`,
      () => reason,
    ],
    [
      'correct entry',
      'post',
      (p) => `attendance/${p.clockInId}/correct`,
      () => ({ occurredAt: `${day}T07:00:00.000Z`, ...reason }),
    ],
    [
      'confirm review',
      'post',
      (p) => `attendance/${p.clockInId}/confirm-review`,
    ],
    [
      'approve correction request',
      'post',
      (p) => `attendance-requests/${p.requestId}/approve`,
    ],
    [
      'reject correction request',
      'post',
      (p) => `attendance-requests/${p.requestId}/reject`,
      () => reason,
    ],
    [
      'youth protection',
      'put',
      () => 'attendance/rules',
      (p) => ({ youthEmployees: [{ employeeId: p.id, youthUntil: null }] }),
    ],
    [
      'book leave',
      'post',
      () => 'leave',
      (p) => ({
        employeeId: p.id,
        startOn: dateOnly(40),
        endOn: dateOnly(46),
      }),
    ],
    [
      'change leave',
      'patch',
      (p) => `leave/${p.bookedLeaveId}`,
      () => ({ note: 'Neu' }),
    ],
    [
      'cancel leave',
      'post',
      (p) => `leave/${p.bookedLeaveId}/cancel`,
      () => reason,
    ],
    ['approve leave', 'post', (p) => `leave/${p.requestedLeaveId}/approve`],
    [
      'reject leave',
      'post',
      (p) => `leave/${p.requestedLeaveId}/reject`,
      () => reason,
    ],
    ['read notice', 'post', (p) => `leave/notices/${p.noticeId}/read`],
    [
      'leave balance',
      'patch',
      (p) => `employees/${p.id}/leave-balance`,
      () => ({ year: currentYear, carryoverMinutes: 1 }),
    ],
    [
      'leave allowance in the employee administration',
      'patch',
      (p) => `/api/employees/${p.id}`,
      () => ({ annualLeaveMinutes: 60 }),
    ],
    [
      'sick interruption',
      'post',
      () => 'leave/sick-interruption',
      (p) => ({
        employeeId: p.id,
        startOn: requestedDay,
        endOn: requestedDay,
        creditVacation: true,
      }),
    ],
    [
      'undo sick interruption',
      'post',
      () => 'leave/sick-interruption/undo',
      (p) => ({
        sickLeaveIds: [p.bookedLeaveId],
        replacedLeaveIds: [],
        createdLeaveIds: [],
      }),
    ],
    [
      'carry-over, also next to an own employee',
      'post',
      () => 'leave/year-end/carryover',
      (p) => ({
        fromYear,
        items: [
          { employeeId: main.id, minutes: 7 },
          { employeeId: p.id, minutes: 7 },
        ],
      }),
    ],
    [
      'leave reminder',
      'post',
      (p) => `leave/year-end/${p.id}/reminder?fromYear=${fromYear}`,
    ],
    [
      'strike leave',
      'post',
      (p) => `leave/year-end/${p.id}/forfeit`,
      () => ({ originYear: fromYear, minutes: 1, ...reason }),
    ],
    ['undo strike', 'post', (p) => `leave/forfeitures/${p.strikeId}/revert`],
    [
      'create work schedule',
      'post',
      (p) => `employees/${p.id}/work-schedule`,
      () => ({ siteId: mainSiteId, effectiveFrom: dateOnly(60), days }),
    ],
    [
      'work schedule preview',
      'post',
      (p) => `employees/${p.id}/work-schedule/leave-preview`,
      () => ({ siteId: mainSiteId, effectiveFrom: dateOnly(60), days }),
    ],
    [
      'change work schedule',
      'patch',
      (p) => `employees/${p.id}/work-schedule/${p.scheduleId}`,
      () => ({ days }),
    ],
    [
      'delete work schedule',
      'delete',
      (p) => `employees/${p.id}/work-schedule/${p.scheduleId}`,
    ],
  ];

  /** Everything the changes above would touch. */
  const stored = () =>
    inTenant(async () => {
      const args = {
        where: {
          tenant_id: tenantId,
          employee_id: { in: [graz.id, main.id] },
        },
        orderBy: { id: 'asc' as const },
      };
      return [
        await prisma.attendanceEvent.findMany(args),
        await prisma.attendanceCorrectionRequest.findMany(args),
        await prisma.leaveRequest.findMany(args),
        await prisma.leaveNotice.findMany(args),
        await prisma.employeeLeaveBalance.findMany(args),
        await prisma.employeeLeaveCarryover.findMany(args),
        await prisma.employeeLeaveForfeiture.findMany(args),
        await prisma.employeeLeaveReminder.findMany(args),
        await prisma.employeeWorkSchedule.findMany(args),
        await prisma.employee.findFirst({
          where: { tenant_id: tenantId, id: graz.id },
        }),
      ];
    });

  // One object per row: with a missing last column Jest would pass its `done` callback instead.
  it.each(
    CASES.map(([name, method, path, body]) => ({ name, method, path, body })),
  )(
    '$name of an employee of the other site answers 404 and changes nothing',
    async ({ method, path, body }) => {
      const before = await stored();
      await call('manager', method, path(graz), body?.(graz)).expect(404);
      expect(await stored()).toEqual(before);
    },
  );

  it('a manager of the site decides the same leave request', async () => {
    await call(
      'allSites',
      'post',
      `leave/${graz.requestedLeaveId}/reject`,
      reason,
    ).expect((res) => {
      if (res.status >= 300) throw new Error(JSON.stringify(res.body));
    });
  });

  it('staff of a closed site is left to managers of all active sites', async () => {
    const setActive = (is_active: boolean) =>
      inTenant(() =>
        prisma.site.updateMany({
          where: { tenant_id: tenantId, id: grazSiteId },
          data: { is_active },
        }),
      );
    await setActive(false);
    try {
      await expect(
        named('manager', 'attendance/report-context'),
      ).resolves.toEqual(['main', 'graz', 'free', 'self']);
    } finally {
      await setActive(true);
    }
  });

  it('after a move the new site sees the older times as well, a planned move changes nothing', async () => {
    const move = (from: string) =>
      inTenant(() =>
        prisma.employeeWorkSchedule.create({
          data: {
            tenant_id: tenantId,
            employee_id: graz.id,
            site_id: mainSiteId,
            effective_from: midnight(from),
          },
        }),
      );
    try {
      await move(dateOnly(30));
      await expect(named('manager', `attendance?${range}`)).resolves.toEqual([
        'main',
        'free',
        'self',
      ]);
      await move(dateOnly(-1));
      await expect(named('manager', `attendance?${range}`)).resolves.toEqual([
        'main',
        'graz',
        'free',
        'self',
      ]);
    } finally {
      await inTenant(() =>
        prisma.employeeWorkSchedule.deleteMany({
          where: {
            tenant_id: tenantId,
            employee_id: graz.id,
            id: { not: graz.scheduleId },
          },
        }),
      );
    }
  });
});
