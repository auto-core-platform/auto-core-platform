import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// Monday in February of next year: always ahead of "today", no holidays seeded.
const bookingYear = new Date().getUTCFullYear() + 1;
const feb1 = `${bookingYear}-02-01`;
const monday = addDays(
  feb1,
  (8 - new Date(`${feb1}T00:00:00.000Z`).getUTCDay()) % 7,
);
const wednesday = addDays(monday, 2);
const thursday = addDays(monday, 3);
const friday = addDays(monday, 4);
const nextWednesday = addDays(wednesday, 7);

const DAY_MINUTES = 570;
const WEEK = 5 * DAY_MINUTES;
const WEEK_MINUS_DAY = 4 * DAY_MINUTES;

describe('Holiday edits re-charge booked vacation (AUT-3434)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let token: string;
  let leaveId: string;

  const api = () => request(app.getHttpServer());
  const auth = () => `Bearer ${token}`;

  async function charged(): Promise<number> {
    return runWithTenantContext(tenantId, async () => {
      const leave = await basePrisma.leaveRequest.findFirstOrThrow({
        where: { id: leaveId, tenant_id: tenantId },
      });
      return leave.minutes_charged;
    });
  }

  async function putWednesdayClosed(isClosed: boolean) {
    const current = await api()
      .get('/api/workshop/settings')
      .set('Authorization', auth())
      .expect(200);
    const openingHours = (
      current.body.openingHours as { weekday: number; isClosed: boolean }[]
    ).map((day) => (day.weekday === 3 ? { ...day, isClosed } : day));
    return api()
      .put('/api/workshop/settings')
      .set('Authorization', auth())
      .send({ ...current.body, openingHours })
      .expect(200);
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'holiday-edit-recalc');
    tenantId = tenant.tenantId;
    token = createTestAuthToken(app.get(AuthService), tenant);
    await api()
      .get('/api/workshop/settings')
      .set('Authorization', auth())
      .expect(200);

    const employee = await runWithTenantContext(tenantId, () =>
      seedTestEmployee(basePrisma, {
        tenantId,
        name: 'Urlaub Mechaniker',
        role: 'MECHANIC',
        annualLeaveMinutes: 30000,
        hiredOn: new Date(Date.UTC(bookingYear - 1, 0, 1)),
      }),
    );
    const leave = await api()
      .post('/api/hr/leave')
      .set('Authorization', auth())
      .send({ employeeId: employee.id, startOn: monday, endOn: friday })
      .expect(201);
    leaveId = leave.body.id;
    expect(leave.body.minutesCharged).toBe(WEEK);
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('follows the closing day through create, move, open/closed switch and delete', async () => {
    const created = await api()
      .post('/api/workshop/holidays')
      .set('Authorization', auth())
      .send({ name: 'Betriebsausflug', observedOn: wednesday })
      .expect(201);
    const id = created.body.id as string;
    const patch = async (body: Record<string, unknown>) => {
      const response = await api()
        .patch(`/api/workshop/holidays/${id}`)
        .set('Authorization', auth())
        .send(body)
        .expect(200);
      return response.body.leaveRecalc;
    };
    expect(await charged()).toBe(WEEK_MINUS_DAY);

    expect(await patch({ observedOn: nextWednesday })).toMatchObject({
      recalculatedLeaves: 1,
      refundedMinutes: -DAY_MINUTES,
    });
    expect(await charged()).toBe(WEEK);

    expect(await patch({ observedOn: thursday })).toMatchObject({
      recalculatedLeaves: 1,
      refundedMinutes: DAY_MINUTES,
    });
    expect(await charged()).toBe(WEEK_MINUS_DAY);

    const halfDay = { isClosed: false, openTime: '08:00', closeTime: '12:00' };
    expect(await patch(halfDay)).toMatchObject({ recalculatedLeaves: 1 });
    expect(await charged()).toBe(WEEK);

    expect(await patch({ isClosed: true })).toMatchObject({
      recalculatedLeaves: 1,
    });
    expect(await charged()).toBe(WEEK_MINUS_DAY);

    await api()
      .delete(`/api/workshop/holidays/${id}`)
      .set('Authorization', auth())
      .expect(200);
    expect(await charged()).toBe(WEEK);
  });

  it('re-charges booked vacation when a weekday becomes a rest day and back', async () => {
    const closed = await putWednesdayClosed(true);
    expect(closed.body.leaveRecalc).toMatchObject({ recalculatedLeaves: 1 });
    expect(await charged()).toBe(WEEK_MINUS_DAY);

    const reopened = await putWednesdayClosed(false);
    expect(reopened.body.leaveRecalc).toMatchObject({ recalculatedLeaves: 1 });
    expect(await charged()).toBe(WEEK);
  });

  it('re-charges booked vacation when holidays are copied from another site', async () => {
    const sourceSiteId = await runWithTenantContext(tenantId, async () => {
      const main = await basePrisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId },
      });
      const source = await basePrisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: main.legal_entity_id,
          code: 'SRC',
          name: 'Quellstandort',
          timezone: main.timezone,
          slot_minutes: 30,
          holiday_country_iso: 'AT',
          is_active: true,
        },
      });
      const user = await basePrisma.tenantMember.findFirstOrThrow({
        where: { tenant_id: tenantId },
      });
      await basePrisma.siteMembership.createMany({
        data: [main.id, source.id].map((siteId) => ({
          tenant_id: tenantId,
          user_id: user.user_id,
          site_id: siteId,
          is_active: true,
        })),
        skipDuplicates: true,
      });
      await basePrisma.workshopHoliday.create({
        data: {
          tenant_id: tenantId,
          site_id: source.id,
          name: 'Fenstertag',
          observed_on: new Date(`${wednesday}T00:00:00.000Z`),
        },
      });
      return source.id;
    });

    const copied = await api()
      .post('/api/workshop/holidays/copy-from-site')
      .set('Authorization', auth())
      .send({ sourceSiteId })
      .expect(200);

    expect(copied.body).toMatchObject({ copied: 1, recalculatedLeaves: 1 });
    expect(await charged()).toBe(WEEK_MINUS_DAY);
  });
});
