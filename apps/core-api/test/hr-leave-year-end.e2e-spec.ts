import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';

interface Row {
  employeeId: string;
  restMinutes: number;
  carryoverMinutes: number;
  status: string;
  lots: Array<{ originYear: number; minutes: number; expiring: boolean }>;
  forfeitures: Array<{ id: string; reason: string }>;
  lastReminderAt: string | null;
}

describe('HR leave year end (AUT-3093, e2e)', () => {
  // The same clock as the API (tenant calendar default: Europe/Vienna); every year below derives from it.
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Vienna',
  }).format(new Date());
  const currentYear = Number(today.slice(0, 4));
  const fromYear = currentYear - 1;
  const ANNUAL = 12_000;

  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let owner: string;
  let sales: string;
  let tech: string;
  let withRestId: string;
  let noRestId: string;
  let minusId: string;
  let foreignId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    tenantId = (await createTestTenant(prisma, 'leave-year-end')).tenantId;
    otherTenantId = (await createTestTenant(prisma, 'leave-year-end-b'))
      .tenantId;

    const login = async (role: 'OWNER' | 'SALES' | 'TECH') => {
      const uid = `e2e-year-end-${role}-${Date.now()}`;
      const user = await prisma.user.create({
        data: { firebaseUid: uid, email: `${uid}@test.local` },
      });
      await seedTestTenantMember(prisma, { tenantId, userId: user.id, role });
      return {
        userId: user.id,
        token: auth.createTestToken({
          sub: uid,
          email: user.email,
          tenantId,
          role,
        }),
      };
    };

    await runWithTenantContext(tenantId, async () => {
      owner = (await login('OWNER')).token;
      sales = (await login('SALES')).token;
      const techLogin = await login('TECH');
      tech = techLogin.token;

      const employee = async (
        name: string,
        carryover: number,
        booked: number,
        userId?: string,
      ) => {
        const { id } = await seedTestEmployee(prisma, {
          tenantId,
          name,
          role: 'MECHANIC',
          userId,
          annualLeaveMinutes: ANNUAL,
          hiredOn: new Date(Date.UTC(currentYear - 4, 0, 1)),
        });
        await prisma.employeeLeaveBalance.create({
          data: {
            tenant_id: tenantId,
            employee_id: id,
            year: fromYear,
            allowance_minutes: ANNUAL,
            carryover_minutes: carryover,
          },
        });
        await book(id, booked);
        return id;
      };
      // 5000 carried from two years ago, 3000 used: the oldest 2000 stay open.
      withRestId = await employee('With Rest', 5000, 3000, techLogin.userId);
      noRestId = await employee('No Rest', 0, ANNUAL);
      minusId = await employee('Minus', 0, ANNUAL + 600);
    });

    await runWithTenantContext(otherTenantId, async () => {
      foreignId = (
        await seedTestEmployee(prisma, {
          tenantId: otherTenantId,
          name: 'Other Tenant',
          role: 'MECHANIC',
        })
      ).id;
    });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(prisma, tenantId);
    if (otherTenantId) await cleanupTestTenantGraph(prisma, otherTenantId);
    await teardownTestApp(app);
  });

  async function book(employeeId: string, minutes: number) {
    await prisma.leaveRequest.create({
      data: {
        tenant_id: tenantId,
        employee_id: employeeId,
        start_on: new Date(Date.UTC(fromYear, 5, 1)),
        end_on: new Date(Date.UTC(fromYear, 5, 1)),
        minutes_charged: minutes,
      },
    });
  }

  const api = (token: string) => ({
    get: (path: string) =>
      request(app.getHttpServer())
        .get(`/api/hr/${path}`)
        .set('Authorization', `Bearer ${token}`),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(`/api/hr/${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
  });

  async function rows(): Promise<Map<string, Row>> {
    const res = await api(owner)
      .get(`leave/year-end?fromYear=${fromYear}`)
      .expect(200);
    return new Map(
      (res.body.employees as Row[]).map((row) => [row.employeeId, row]),
    );
  }

  const carry = (ids: string[]) =>
    api(owner)
      .post('leave/year-end/carryover', {
        fromYear,
        items: ids.map((employeeId) => ({ employeeId })),
      })
      .expect(200);

  const openMinutes = (row: Row) =>
    row.lots.map(({ originYear, minutes }) => [originYear, minutes]);

  it('carries all rests in one call, only once, and keeps the origin years', async () => {
    const before = await rows();
    expect(before.get(withRestId)).toMatchObject({
      restMinutes: ANNUAL + 2000,
      status: 'OPEN',
    });
    expect(before.get(noRestId)).toMatchObject({
      restMinutes: 0,
      status: 'NONE',
    });
    expect(before.get(minusId)).toMatchObject({
      restMinutes: -600,
      status: 'NONE',
    });

    await carry([withRestId, noRestId, minusId]);
    await carry([withRestId, noRestId, minusId]);

    const after = await rows();
    const withRest = after.get(withRestId)!;
    expect(withRest).toMatchObject({
      carryoverMinutes: ANNUAL + 2000,
      status: 'DONE',
    });
    expect(openMinutes(withRest)).toEqual([
      [currentYear - 2, 2000],
      [fromYear, ANNUAL],
      [currentYear, ANNUAL],
    ]);
    // Two years old leave may lapse on 31 December of this year: flagged from 30 June on, never removed.
    expect(withRest.lots[0].expiring).toBe(today >= `${currentYear}-06-30`);
    for (const id of [noRestId, minusId]) {
      expect(after.get(id)!.carryoverMinutes).toBe(0);
      expect(openMinutes(after.get(id)!)).toEqual([[currentYear, ANNUAL]]);
    }
  });

  it('marks the carry-over outdated after a change in the old year', async () => {
    await runWithTenantContext(tenantId, () => book(withRestId, 500));
    expect((await rows()).get(withRestId)).toMatchObject({
      status: 'OUTDATED',
      restMinutes: ANNUAL + 1500,
    });

    await carry([withRestId]);

    expect((await rows()).get(withRestId)).toMatchObject({
      status: 'DONE',
      carryoverMinutes: ANNUAL + 1500,
    });
  });

  it('strikes only open carried leave, with a reason, and gives it back on undo', async () => {
    const strike = (minutes: number, reason: string, originYear: number) =>
      api(owner).post(`leave/year-end/${withRestId}/forfeit`, {
        originYear,
        minutes,
        reason,
      });
    await strike(100, '  ', currentYear - 2).expect(400);
    const tooMuch = await strike(1501, 'x', currentYear - 2).expect(409);
    expect(tooMuch.body.code).toBe('LEAVE_FORFEIT_EXCEEDS_REST');
    await strike(100, 'own year', currentYear).expect(409);

    await strike(1500, 'Confirmed by payroll', currentYear - 2).expect(204);

    const struck = (await rows()).get(withRestId)!;
    expect(struck.carryoverMinutes).toBe(ANNUAL);
    expect(openMinutes(struck)[0]).toEqual([fromYear, ANNUAL]);
    expect(struck.forfeitures).toEqual([
      expect.objectContaining({ reason: 'Confirmed by payroll' }),
    ]);
    // Carrying again must not bring struck leave back.
    await carry([withRestId]);
    expect((await rows()).get(withRestId)!.carryoverMinutes).toBe(ANNUAL);

    const id = struck.forfeitures[0].id;
    await api(owner).post(`leave/forfeitures/${id}/revert`).expect(204);
    const again = await api(owner)
      .post(`leave/forfeitures/${id}/revert`)
      .expect(409);
    expect(again.body.code).toBe('LEAVE_FORFEIT_ALREADY_REVERTED');
    expect((await rows()).get(withRestId)!.carryoverMinutes).toBe(
      ANNUAL + 1500,
    );
  });

  it('logs a reminder with its date and shows it to the employee', async () => {
    expect((await api(tech).get('me/leave').expect(200)).body.reminder).toBe(
      null,
    );

    await api(owner).post(`leave/year-end/${withRestId}/reminder`).expect(204);

    expect((await rows()).get(withRestId)!.lastReminderAt).not.toBeNull();
    const mine = await api(tech).get('me/leave').expect(200);
    expect(mine.body.reminder).toMatchObject({
      year: currentYear,
      expiresOn: `${currentYear}-12-31`,
      minutes: 1500 + 2 * ANNUAL,
    });
  });

  it('shows a hand-entered carryover and leaves it alone in the one click', async () => {
    const key = {
      tenant_id_employee_id_year: {
        tenant_id: tenantId,
        employee_id: noRestId,
        year: currentYear,
      },
    };
    await runWithTenantContext(tenantId, () =>
      prisma.employeeLeaveBalance.update({
        where: key,
        data: { carryover_minutes: 960 },
      }),
    );
    await runWithTenantContext(tenantId, () =>
      prisma.employeeLeaveCarryover.deleteMany({
        where: {
          tenant_id: tenantId,
          employee_id: noRestId,
          year: currentYear,
        },
      }),
    );
    expect((await rows()).get(noRestId)).toMatchObject({
      status: 'MANUAL',
      carryoverMinutes: 960,
    });

    await carry([noRestId]);

    expect((await rows()).get(noRestId)!.carryoverMinutes).toBe(960);
  });

  it('keeps a strike and a reminder of last year', async () => {
    const base = {
      tenant_id: tenantId,
      employee_id: minusId,
      year: fromYear,
      minutes: 60,
    };
    await runWithTenantContext(tenantId, async () => {
      await prisma.employeeLeaveForfeiture.create({
        data: { ...base, origin_year: currentYear - 3, reason: 'last year' },
      });
      await prisma.employeeLeaveReminder.create({ data: base });
    });

    const row = (await rows()).get(minusId)!;
    expect(row.forfeitures).toEqual([
      expect.objectContaining({ reason: 'last year' }),
    ]);
    expect(row.lastReminderAt).not.toBeNull();
    await api(owner)
      .post(`leave/forfeitures/${row.forfeitures[0].id}/revert`)
      .expect(204);
  });

  it('rejects other years and employees of another tenant', async () => {
    const year = await api(owner)
      .post('leave/year-end/carryover', {
        fromYear: currentYear - 2,
        items: [{ employeeId: withRestId }],
      })
      .expect(400);
    expect(year.body.code).toBe('LEAVE_CARRYOVER_YEAR_INVALID');
    await api(owner)
      .post('leave/year-end/carryover', {
        fromYear,
        items: [{ employeeId: foreignId }],
      })
      .expect(404);
    await api(owner).post(`leave/year-end/${foreignId}/reminder`).expect(404);
  });

  it.each(['SALES', 'TECH'])(
    'denies the office actions to %s',
    async (role) => {
      const client = api(role === 'SALES' ? sales : tech);
      await client.get('leave/year-end').expect(403);
      await client
        .post('leave/year-end/carryover', {
          fromYear,
          items: [{ employeeId: withRestId }],
        })
        .expect(403);
      await client.post(`leave/year-end/${withRestId}/reminder`).expect(403);
      await client
        .post(`leave/year-end/${withRestId}/forfeit`, {
          originYear: fromYear,
          minutes: 1,
          reason: 'x',
        })
        .expect(403);
      await client.post(`leave/forfeitures/${withRestId}/revert`).expect(403);
    },
  );
});
