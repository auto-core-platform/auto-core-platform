import { INestApplication } from '@nestjs/common';
import {
  EmployeeRole,
  LeaveRequestStatus,
  WorkshopOrderStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { hashOtpCode } from '../src/online-booking/online-booking-otp.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  addIsoDays,
  formatLocalDate,
  parseLocalDate,
  zonedWallClockToUtc,
} from '../src/workshop/workshop-planner.time.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const TIME_ZONE = 'Europe/Vienna';
const CODE = '123456';

/** The first Monday at least a week ahead: past the online lead time, inside the booking horizon. */
function nextMonday(): string {
  let date = addIsoDays(formatLocalDate(new Date(), TIME_ZONE), 7);
  while (new Date(`${date}T12:00:00.000Z`).getUTCDay() !== 1) {
    date = addIsoDays(date, 1);
  }
  return date;
}

function at(isoDate: string, hour: number): Date {
  const { year, month, day } = parseLocalDate(isoDate);
  return zonedWallClockToUtc(TIME_ZONE, year, month, day, hour, 0);
}

const MONDAY = nextMonday();
/** The only mechanic is on leave. */
const TUESDAY = addIsoDays(MONDAY, 1);
/** Labor planned without a bay leaves one of the mechanic's 8 hours. */
const WEDNESDAY = addIsoDays(MONDAY, 2);
const THURSDAY = addIsoDays(MONDAY, 3);
/** Open 08:00-12:00, but nobody works. */
const SATURDAY = addIsoDays(MONDAY, 5);
const NEXT_MONDAY = addIsoDays(MONDAY, 7);

describe('Free slots need a free mechanic (AUT-3825 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;
  let typeId: string;
  let token: string;
  const slug = `aut3825-${randomUUID().slice(0, 8)}`;

  const api = (path: string) => `/api/public/online-booking/${slug}${path}`;
  const localDates = (slots: { startAt: string }[]) =>
    slots.map((slot) => formatLocalDate(new Date(slot.startAt), TIME_ZONE));

  async function plannerDates(fromDate: string): Promise<string[]> {
    const res = await request(app.getHttpServer())
      .get('/api/workshop/planner/slots')
      .query({ durationMinutes: 120, fromDate, limit: 1 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return localDates(res.body.slots as { startAt: string }[]);
  }

  async function onlineDates(): Promise<Set<string>> {
    const res = await request(app.getHttpServer())
      .get(api('/slots'))
      .query({
        appointmentTypeId: typeId,
        from: at(MONDAY, 0).toISOString(),
        to: at(NEXT_MONDAY, 0).toISOString(),
      })
      .expect(200);
    return new Set(localDates(res.body.slots as { startAt: string }[]));
  }

  async function verify(slot: Date) {
    const id = randomUUID();
    const email = `${id.slice(0, 8)}@example.com`;
    const plate = `W ${id.slice(0, 6)}`;
    await prisma.workshopBookingRequest.create({
      data: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        appointment_type_id: typeId,
        customer_name: 'Max Muster',
        email,
        email_normalized: email,
        plate,
        plate_normalized: plate.replace(/[\s-]+/g, '').toUpperCase(),
        otp_hash: hashOtpCode(id, CODE),
        otp_issued_at: new Date(),
        pending_expires_at: new Date(Date.now() + 15 * 60_000),
      },
    });
    return request(app.getHttpServer())
      .post(api(`/requests/${id}/verify`))
      .set('Idempotency-Key', `key-${id}`)
      .send({ code: CODE, slotStartAt: slot.toISOString() });
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut3825');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant, {
      role: 'ADMIN',
    });
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: true },
    });
    await prisma.workshopOnlineBookingSettings.create({
      data: { tenant_id: tenantId, site_id: siteId, public_slug: slug },
    });
    typeId = (
      await prisma.workshopAppointmentType.create({
        data: {
          tenant_id: tenantId,
          name: 'Two hours',
          default_duration_minutes: 120,
          is_online_bookable: true,
        },
      })
    ).id;
    await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: 'Bay 1',
        sort_order: 1,
      },
    });
    const mechanic = await prisma.employee.create({
      data: {
        tenant_id: tenantId,
        name: 'Only Mechanic',
        role: EmployeeRole.MECHANIC,
        is_active: true,
      },
    });
    const schedule = await prisma.employeeWorkSchedule.create({
      data: {
        tenant_id: tenantId,
        employee_id: mechanic.id,
        effective_from: new Date(`${addIsoDays(MONDAY, -365)}T00:00:00.000Z`),
      },
    });
    await prisma.employeeWorkScheduleDay.createMany({
      data: [1, 2, 3, 4, 5].map((weekday) => ({
        tenant_id: tenantId,
        schedule_id: schedule.id,
        weekday,
        is_working: true,
        start_time: '08:00',
        end_time: '16:30',
        break_minutes: 30,
      })),
    });
    const leaveDay = new Date(`${TUESDAY}T00:00:00.000Z`);
    await prisma.leaveRequest.create({
      data: {
        tenant_id: tenantId,
        employee_id: mechanic.id,
        start_on: leaveDay,
        end_on: leaveDay,
        status: LeaveRequestStatus.BOOKED,
        minutes_charged: 480,
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        vin: `VIN3825${Date.now()}`,
      },
    });
    await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: 'WO-3825',
        status: WorkshopOrderStatus.SCHEDULED,
        vehicle_id: vehicle.id,
        odometer: 1000,
        fuel_level: 50,
        scheduled_start_at: at(WEDNESDAY, 8),
        scheduled_end_at: at(WEDNESDAY, 15),
      },
    });
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('WHEN searched from a day without a present mechanic THEN that day is not offered', async () => {
    expect(await plannerDates(TUESDAY)).toEqual([THURSDAY]);
  });

  it('WHEN searched from a day without enough free mechanic hours THEN that day is not offered', async () => {
    expect(await plannerDates(WEDNESDAY)).toEqual([THURSDAY]);
  });

  it('WHEN searched from a Saturday without duty THEN the search and the capacity table agree', async () => {
    expect(await plannerDates(SATURDAY)).toEqual([NEXT_MONDAY]);

    const week = await request(app.getHttpServer())
      .get('/api/workshop/capacity')
      .query({ weekStart: MONDAY })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const saturday = (
      week.body.days as { date: string; availableHours: number }[]
    ).find((day) => day.date === SATURDAY);
    expect(saturday?.availableHours).toBe(0);
  });

  it('WHEN a customer books online THEN the same days are missing and verify refuses them', async () => {
    const dates = await onlineDates();
    expect(dates).toContain(MONDAY);
    expect(dates).toContain(THURSDAY);
    for (const closed of [TUESDAY, WEDNESDAY, SATURDAY]) {
      expect(dates).not.toContain(closed);
    }

    for (const day of [TUESDAY, WEDNESDAY, SATURDAY]) {
      const refused = await verify(at(day, 10));
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('ONLINE_BOOKING_SLOT_TAKEN');
    }
    expect((await verify(at(THURSDAY, 10))).status).toBe(200);
  });

  it('WHEN the site has no mechanics THEN suggestions still come on every open day', async () => {
    await prisma.employee.updateMany({
      where: { tenant_id: tenantId },
      data: { is_active: false },
    });

    expect(await plannerDates(TUESDAY)).toEqual([TUESDAY]);
    expect(await plannerDates(SATURDAY)).toEqual([SATURDAY]);
    expect(await onlineDates()).toContain(SATURDAY);
  });
});
