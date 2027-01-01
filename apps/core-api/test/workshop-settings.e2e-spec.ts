import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { calendarYearInTimeZone } from '../src/sales/helpers/invoice-number.helpers.js';
import { OPENHOLIDAYS_FETCH } from '../src/workshop/openholidays.client.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const DEFAULT_OPENING_HOURS = [
  { weekday: 1, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 2, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 3, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 4, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 6, isClosed: false, openTime: '08:00', closeTime: '12:00' },
  { weekday: 7, isClosed: true, openTime: '07:30', closeTime: '17:00' },
] as const;

// Derived from the clock so no calendar literal is compared with "today".
const IMPACT_PROBE_DATE = new Date(Date.now() + 400 * 86_400_000)
  .toISOString()
  .slice(0, 10);

const openHolidaysFetchMock = jest.fn();

function openHolidaysOk(rows: unknown[]) {
  openHolidaysFetchMock.mockResolvedValue({
    ok: true,
    json: async () => rows,
  });
}

describe('Workshop settings and holidays (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(OPENHOLIDAYS_FETCH)
      .useValue(openHolidaysFetchMock)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(basePrisma, 'workshop-settings');
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('GET /settings seeds seven weekday rows with documented defaults', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/workshop/settings')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(response.body.timezone).toBe('Europe/Vienna');
    expect(response.body.slotMinutes).toBe(30);
    expect(response.body.holidayCountryIso).toBe('AT');
    expect(response.body.openingHours).toHaveLength(7);
    expect(response.body.openingHours).toEqual(
      expect.arrayContaining(
        DEFAULT_OPENING_HOURS.map((hour) => expect.objectContaining(hour)),
      ),
    );
  });

  it('PUT /settings rejects invalid slotMinutes and close_time <= open_time', async () => {
    await request(app.getHttpServer())
      .put('/api/workshop/settings')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        timezone: 'Europe/Vienna',
        slotMinutes: 45,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: DEFAULT_OPENING_HOURS,
      })
      .expect(400);

    const badHours = DEFAULT_OPENING_HOURS.map((hour) =>
      hour.weekday === 1
        ? { ...hour, isClosed: false, openTime: '17:00', closeTime: '07:30' }
        : hour,
    );

    await request(app.getHttpServer())
      .put('/api/workshop/settings')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: badHours,
      })
      .expect(400);
  });

  it('PUT /settings round-trips timezone and weekday hours', async () => {
    const updatedHours = DEFAULT_OPENING_HOURS.map((hour) =>
      hour.weekday === 3
        ? { ...hour, openTime: '08:00', closeTime: '16:00' }
        : hour,
    );

    const response = await request(app.getHttpServer())
      .put('/api/workshop/settings')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        timezone: 'Europe/Berlin',
        slotMinutes: 60,
        holidayCountryIso: 'DE',
        holidaySubdivisionCode: 'DE-BY',
        openingHours: updatedHours,
      })
      .expect(200);

    expect(response.body.timezone).toBe('Europe/Berlin');
    expect(response.body.slotMinutes).toBe(60);
    expect(response.body.holidayCountryIso).toBe('DE');
    expect(response.body.holidaySubdivisionCode).toBe('DE-BY');
    expect(
      response.body.openingHours.find(
        (hour: { weekday: number }) => hour.weekday === 3,
      ),
    ).toEqual(
      expect.objectContaining({
        openTime: '08:00',
        closeTime: '16:00',
      }),
    );
  });

  it('PUT /settings stores a weekday break, nulls it on closed days and keeps it tenant-scoped', async () => {
    const hours = DEFAULT_OPENING_HOURS.map((hour) => {
      if (hour.weekday === 2) {
        return { ...hour, breakStart: '12:00', breakEnd: '12:30' };
      }
      // A break sent for a closed day is not stored.
      if (hour.weekday === 7) {
        return { ...hour, breakStart: '12:00', breakEnd: '12:30' };
      }
      return hour;
    });

    await request(app.getHttpServer())
      .put('/api/workshop/settings')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: hours,
      })
      .expect(200);

    const read = await request(app.getHttpServer())
      .get('/api/workshop/settings')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const byDay = (weekday: number) =>
      read.body.openingHours.find(
        (hour: { weekday: number }) => hour.weekday === weekday,
      );
    expect(byDay(2)).toEqual(
      expect.objectContaining({ breakStart: '12:00', breakEnd: '12:30' }),
    );
    expect(byDay(1).breakStart).toBeNull();
    expect(byDay(7).breakStart).toBeNull();
    expect(byDay(7).breakEnd).toBeNull();

    const otherTenant = await createTestTenant(
      basePrisma,
      'workshop-settings-break-other',
    );
    try {
      const otherToken = createTestAuthToken(app.get(AuthService), otherTenant);
      const other = await request(app.getHttpServer())
        .get('/api/workshop/settings')
        .set('Authorization', `Bearer ${otherToken}`)
        .expect(200);
      expect(
        other.body.openingHours.every(
          (hour: { breakStart: string | null }) => hour.breakStart === null,
        ),
      ).toBe(true);
    } finally {
      await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId);
    }
  });

  it('holiday CRUD supports closed and short days', async () => {
    const closed = await request(app.getHttpServer())
      .post('/api/workshop/holidays')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Nationalfeiertag',
        observedOn: '2026-10-26',
        isClosed: true,
      })
      .expect(201);

    expect(closed.body).toEqual(
      expect.objectContaining({
        name: 'Nationalfeiertag',
        observedOn: '2026-10-26',
        isClosed: true,
        source: 'MANUAL',
      }),
    );

    const short = await request(app.getHttpServer())
      .post('/api/workshop/holidays')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Christmas Eve',
        observedOn: '2026-12-24',
        isClosed: false,
        openTime: '08:00',
        closeTime: '12:00',
      })
      .expect(201);

    expect(short.body).toEqual(
      expect.objectContaining({
        name: 'Christmas Eve',
        observedOn: '2026-12-24',
        isClosed: false,
        openTime: '08:00',
        closeTime: '12:00',
      }),
    );

    const list = await request(app.getHttpServer())
      .get('/api/workshop/holidays')
      .query({ from: '2026-01-01', to: '2026-12-31' })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(list.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: closed.body.id }),
        expect.objectContaining({ id: short.body.id }),
      ]),
    );

    await request(app.getHttpServer())
      .delete(`/api/workshop/holidays/${short.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
  });

  it('holiday create returns 409 when dates collide', async () => {
    await request(app.getHttpServer())
      .post('/api/workshop/holidays')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Betriebsurlaub',
        observedOn: '2026-08-15',
        repeatsAnnually: true,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/workshop/holidays')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Company holiday',
        observedOn: '2027-08-15',
        repeatsAnnually: true,
      })
      .expect(409);
  });

  it('holiday list rejects from after to and projects yearly holidays (AUT-2631)', async () => {
    const isLeap = (y: number) =>
      (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    let leapYear = calendarYearInTimeZone(new Date()) + 1;
    while (!isLeap(leapYear)) leapYear += 1;
    const plainYear = leapYear + 1;
    let nextLeapYear = leapYear + 1;
    while (!isLeap(nextLeapYear)) nextLeapYear += 1;
    const leap = await request(app.getHttpServer())
      .post('/api/workshop/holidays')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Schalttag',
        observedOn: `${leapYear}-02-29`,
        repeatsAnnually: true,
      })
      .expect(201);

    const outside = await request(app.getHttpServer())
      .get('/api/workshop/holidays')
      .query({ from: `${plainYear}-01-01`, to: `${plainYear}-12-31` })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(outside.body.data).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: leap.body.id })]),
    );

    const nextOccurrence = await request(app.getHttpServer())
      .get('/api/workshop/holidays')
      .query({ from: `${nextLeapYear}-01-01`, to: `${nextLeapYear}-12-31` })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(nextOccurrence.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: leap.body.id,
          observedOn: `${nextLeapYear}-02-29`,
          originalDate: `${leapYear}-02-29`,
        }),
      ]),
    );

    const stored = await request(app.getHttpServer())
      .get('/api/workshop/holidays')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const storedRows = stored.body.data.filter(
      (h: { id: string }) => h.id === leap.body.id,
    );
    expect(storedRows).toEqual([
      expect.objectContaining({ observedOn: `${leapYear}-02-29` }),
    ]);

    const oneOff = await request(app.getHttpServer())
      .post('/api/workshop/holidays')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ name: 'Einmalig', observedOn: `${plainYear}-03-03` })
      .expect(201);
    const otherYear = await request(app.getHttpServer())
      .get('/api/workshop/holidays')
      .query({ from: `${plainYear + 1}-01-01`, to: `${plainYear + 1}-12-31` })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(otherYear.body.data).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: oneOff.body.id })]),
    );
    await request(app.getHttpServer())
      .delete(`/api/workshop/holidays/${oneOff.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const tooLarge = await request(app.getHttpServer())
      .get('/api/workshop/holidays')
      .query({
        from: `${plainYear - 20}-01-01`,
        to: `${plainYear + 20}-12-31`,
      })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);
    expect(tooLarge.body.code).toBe('HOLIDAY_RANGE_TOO_LARGE');

    const reversed = await request(app.getHttpServer())
      .get('/api/workshop/holidays')
      .query({ from: `${plainYear}-12-31`, to: `${plainYear}-01-01` })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);
    expect(reversed.body.code).toBe('HOLIDAY_RANGE_INVALID');

    await request(app.getHttpServer())
      .get('/api/workshop/holidays')
      .query({ from: `${plainYear}-01-01`, to: `${plainYear}-01-01` })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/workshop/holidays/${leap.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
  });

  it('SALES can read settings but cannot write hours or holidays', async () => {
    const salesTenant = await createTestTenant(
      basePrisma,
      'workshop-settings-sales',
    );
    await runWithTenantContext(salesTenant.tenantId, async () => {
      await basePrisma.tenantMember.updateMany({
        where: {
          tenant_id: salesTenant.tenantId,
          user: { firebaseUid: salesTenant.firebaseUid },
        },
        data: { role: 'SALES' },
      });
    });
    const salesToken = createTestAuthToken(app.get(AuthService), {
      ...salesTenant,
      role: 'SALES',
    });

    await request(app.getHttpServer())
      .get('/api/workshop/settings')
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .put('/api/workshop/settings')
      .set('Authorization', `Bearer ${salesToken}`)
      .send({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: DEFAULT_OPENING_HOURS,
      })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/workshop/holidays')
      .set('Authorization', `Bearer ${salesToken}`)
      .send({
        name: 'Blocked',
        observedOn: '2026-11-01',
      })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/workshop/holidays/impact')
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ holiday: { observedOn: IMPACT_PROBE_DATE } })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/workshop/holidays/import')
      .set('Authorization', `Bearer ${salesToken}`)
      .send({})
      .expect(403);

    await request(app.getHttpServer())
      .patch('/api/workshop/holidays/11111111-1111-4111-8111-111111111111')
      .set('Authorization', `Bearer ${salesToken}`)
      .send({ name: 'Blocked' })
      .expect(403);

    await request(app.getHttpServer())
      .delete('/api/workshop/holidays/11111111-1111-4111-8111-111111111111')
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(403);

    await cleanupTestTenantGraph(basePrisma, salesTenant.tenantId);
  });

  it('POST /holidays/impact returns an empty list when no appointment is affected', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/workshop/holidays/impact')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ holiday: { observedOn: IMPACT_PROBE_DATE, isClosed: true } })
      .expect(200);

    expect(response.body).toEqual({ total: 0, conflicts: [] });

    // Exact field set the holiday dialog sends (edit of an existing holiday).
    const dialogResponse = await request(app.getHttpServer())
      .post('/api/workshop/holidays/impact')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        holiday: {
          holidayId: '11111111-1111-4111-8111-111111111111',
          observedOn: IMPACT_PROBE_DATE,
          repeatsAnnually: false,
          isClosed: false,
          openTime: '08:00',
          closeTime: '12:00',
        },
      })
      .expect(200);
    expect(dialogResponse.body).toEqual({ total: 0, conflicts: [] });

    await request(app.getHttpServer())
      .post('/api/workshop/holidays/impact')
      .set('Authorization', `Bearer ${authToken}`)
      .send({})
      .expect(400);
  });

  it('POST /holidays/import imports AT public days for current and next year', async () => {
    const currentYear = calendarYearInTimeZone(new Date());
    openHolidaysOk([
      {
        id: 'oh-neujahr',
        startDate: `${currentYear + 1}-05-01`,
        endDate: `${currentYear + 1}-05-01`,
        type: 'Public',
        nationwide: true,
        name: [{ language: 'DE', text: 'Staatsfeiertag' }],
      },
      {
        id: 'oh-next',
        startDate: `${currentYear + 1}-01-01`,
        endDate: `${currentYear + 1}-01-01`,
        type: 'Public',
        nationwide: true,
        name: [{ language: 'DE', text: 'Neujahr' }],
      },
    ]);

    const response = await request(app.getHttpServer())
      .post('/api/workshop/holidays/import')
      .set('Authorization', `Bearer ${authToken}`)
      .send({})
      .expect(201);

    expect(response.body.imported).toBe(2);
    expect(response.body.skipped).toBe(0);
    expect(response.body.yearFrom).toBe(currentYear);
    expect(response.body.yearTo).toBe(currentYear + 1);

    const list = await request(app.getHttpServer())
      .get('/api/workshop/holidays')
      .query({
        from: `${currentYear}-01-01`,
        to: `${currentYear + 1}-12-31`,
      })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(list.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Staatsfeiertag',
          observedOn: `${currentYear + 1}-05-01`,
          source: 'IMPORTED',
        }),
        expect.objectContaining({
          observedOn: `${currentYear + 1}-01-01`,
          source: 'IMPORTED',
        }),
      ]),
    );
  });

  it('POST /holidays/import replaces imported days after a country change and keeps deletions (AUT-3436)', async () => {
    const tenant = await createTestTenant(basePrisma, 'workshop-country');
    const token = createTestAuthToken(app.get(AuthService), tenant);
    const year = calendarYearInTimeZone(new Date()) + 1;
    const day = (monthDay: string) => ({
      id: `oh-${monthDay}`,
      startDate: `${year}-${monthDay}`,
      endDate: `${year}-${monthDay}`,
      type: 'Public',
      nationwide: true,
      name: [{ language: 'DE', text: monthDay }],
    });
    const runImport = async (...monthDays: string[]) => {
      openHolidaysOk(monthDays.map(day));
      const response = await request(app.getHttpServer())
        .post('/api/workshop/holidays/import')
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(201);
      return response.body as {
        imported: number;
        removed: number;
        skipped: number;
      };
    };
    const list = async () => {
      const response = await request(app.getHttpServer())
        .get('/api/workshop/holidays')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      return response.body.data as { id: string; observedOn: string }[];
    };

    await runImport('10-26', '12-08', '12-25');
    const changed = await runImport('10-03', '12-08', '12-25');
    expect(changed).toMatchObject({ imported: 1, removed: 1, skipped: 0 });

    const conception = (await list()).find(
      (row) => row.observedOn === `${year}-12-08`,
    );
    await request(app.getHttpServer())
      .delete(`/api/workshop/holidays/${conception!.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const again = await runImport('10-03', '12-08', '12-25');
    expect(again).toMatchObject({ imported: 0, removed: 0, skipped: 1 });
    expect((await list()).map((row) => row.observedOn)).toEqual([
      `${year}-10-03`,
      `${year}-12-25`,
    ]);
  });

  it('POST /holidays/import re-charges existing vacation, audits it and reports the count', async () => {
    const leaveTenant = await createTestTenant(
      basePrisma,
      'workshop-leave-recalc',
    );
    const leaveToken = createTestAuthToken(app.get(AuthService), leaveTenant);
    const nextYear = calendarYearInTimeZone(new Date()) + 1;
    // Monday to Friday of the first full week of next year, holiday on Wednesday.
    const jan1Weekday = new Date(`${nextYear}-01-01T00:00:00.000Z`).getUTCDay();
    const monday = new Date(Date.UTC(nextYear, 0, 1 + ((8 - jan1Weekday) % 7)));
    const iso = (offset: number) =>
      new Date(monday.getTime() + offset * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const wednesday = iso(2);
    const workdayMinutes = 570; // 07:30-17:00 seed schedule

    const leaveId = await runWithTenantContext(
      leaveTenant.tenantId,
      async () => {
        const employee = await seedTestEmployee(basePrisma, {
          tenantId: leaveTenant.tenantId,
          name: 'Leave Recalc Mechanic',
          role: 'MECHANIC',
        });
        const leave = await basePrisma.leaveRequest.create({
          data: {
            tenant_id: leaveTenant.tenantId,
            employee_id: employee.id,
            start_on: new Date(`${iso(0)}T00:00:00.000Z`),
            end_on: new Date(`${iso(4)}T00:00:00.000Z`),
            status: 'BOOKED',
            leave_type: 'VACATION',
            minutes_charged: 5 * workdayMinutes,
          },
        });
        return leave.id;
      },
    );
    openHolidaysOk([
      {
        id: 'oh-recalc',
        startDate: wednesday,
        endDate: wednesday,
        type: 'Public',
        nationwide: true,
        name: [{ language: 'DE', text: 'Testfeiertag' }],
      },
    ]);

    const response = await request(app.getHttpServer())
      .post('/api/workshop/holidays/import')
      .set('Authorization', `Bearer ${leaveToken}`)
      .send({})
      .expect(201);

    expect(response.body.recalculatedLeaves).toBe(1);
    expect(response.body.refundedMinutes).toBe(workdayMinutes);
    expect(response.body.skippedLeaves).toBe(0);

    await runWithTenantContext(leaveTenant.tenantId, async () => {
      const leave = await basePrisma.leaveRequest.findFirstOrThrow({
        where: { id: leaveId, tenant_id: leaveTenant.tenantId },
      });
      expect(leave.minutes_charged).toBe(4 * workdayMinutes);
      const audit = await basePrisma.auditLog.findMany({
        where: {
          tenant_id: leaveTenant.tenantId,
          entity_type: 'LeaveRequest',
          entity_id: leaveId,
        },
      });
      expect(audit).toHaveLength(1);
      expect(audit[0].before).toMatchObject({
        minutes_charged: 5 * workdayMinutes,
      });
      expect(audit[0].after).toMatchObject({
        minutes_charged: 4 * workdayMinutes,
      });
    });

    await cleanupTestTenantGraph(basePrisma, leaveTenant.tenantId);
  });

  it('POST /holidays/import is idempotent and refreshes imported rows', async () => {
    // Next year: an import leaves past days alone (AUT-3436).
    const nextYear = calendarYearInTimeZone(new Date()) + 1;
    openHolidaysOk([
      {
        id: 'oh-idempotent',
        startDate: `${nextYear}-05-02`,
        endDate: `${nextYear}-05-02`,
        type: 'Public',
        nationwide: true,
        name: [{ language: 'DE', text: 'Staatsfeiertag' }],
      },
    ]);

    const first = await request(app.getHttpServer())
      .post('/api/workshop/holidays/import')
      .set('Authorization', `Bearer ${authToken}`)
      .send({})
      .expect(201);

    expect(first.body.imported).toBe(1);

    openHolidaysOk([
      {
        id: 'oh-idempotent',
        startDate: `${nextYear}-05-02`,
        endDate: `${nextYear}-05-02`,
        type: 'Public',
        nationwide: true,
        name: [{ language: 'DE', text: 'Staatsfeiertag (updated)' }],
      },
    ]);

    const second = await request(app.getHttpServer())
      .post('/api/workshop/holidays/import')
      .set('Authorization', `Bearer ${authToken}`)
      .send({})
      .expect(201);

    expect(second.body.imported).toBe(0);
    expect(second.body.skipped).toBe(0);

    const rows = await prisma.workshopHoliday.findMany({
      where: {
        tenant_id: tenantId,
        observed_on: new Date(`${nextYear}-05-02T00:00:00.000Z`),
      },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe('Staatsfeiertag (updated)');
  });

  it('POST /holidays/import skips dates that collide with MANUAL holidays', async () => {
    // Next year: an import leaves past days alone (AUT-3436).
    const nextYear = calendarYearInTimeZone(new Date()) + 1;
    await request(app.getHttpServer())
      .post('/api/workshop/holidays')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'Betriebsurlaub',
        observedOn: `${nextYear}-12-24`,
        isClosed: true,
      })
      .expect(201);

    openHolidaysOk([
      {
        id: 'oh-neujahr',
        startDate: `${nextYear}-01-01`,
        endDate: `${nextYear}-01-01`,
        type: 'Public',
        nationwide: true,
        name: [{ language: 'DE', text: 'Neujahr' }],
      },
      {
        id: 'oh-xmas-eve',
        startDate: `${nextYear}-12-24`,
        endDate: `${nextYear}-12-24`,
        type: 'Public',
        nationwide: true,
        name: [{ language: 'DE', text: 'Heiliger Abend' }],
      },
    ]);

    const response = await request(app.getHttpServer())
      .post('/api/workshop/holidays/import')
      .set('Authorization', `Bearer ${authToken}`)
      .send({})
      .expect(201);

    expect(response.body.imported).toBe(1);
    expect(response.body.skipped).toBe(1);

    const manual = await prisma.workshopHoliday.findFirst({
      where: {
        tenant_id: tenantId,
        observed_on: new Date(`${nextYear}-12-24T00:00:00.000Z`),
      },
    });
    expect(manual?.name).toBe('Betriebsurlaub');
    expect(manual?.source).toBe('MANUAL');
  });

  it('POST /holidays/import returns 502 when OpenHolidays times out', async () => {
    openHolidaysFetchMock.mockImplementation(
      (_url: string, init?: RequestInit) => {
        return new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        });
      },
    );

    await request(app.getHttpServer())
      .post('/api/workshop/holidays/import')
      .set('Authorization', `Bearer ${authToken}`)
      .send({})
      .expect(502);
  });
});
