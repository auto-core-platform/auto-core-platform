import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('HR working time limits and hints (AUT-3010, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let ownerToken: string;
  let techToken: string;
  let techEmployeeId: string;
  let foreignEmployeeId: string;

  const get = (token: string, url: string) =>
    request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${token}`);
  const put = (token: string, body: object) =>
    request(app.getHttpServer())
      .put('/api/hr/attendance/rules')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  async function member(auth: AuthService, role: 'OWNER' | 'TECH') {
    const uid = `e2e-rules-${role}-${Date.now()}`;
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
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    tenantId = (await createTestTenant(prisma, 'hr-rules')).tenantId;
    otherTenantId = (await createTestTenant(prisma, 'hr-rules-other')).tenantId;
    await runWithTenantContext(otherTenantId, async () => {
      foreignEmployeeId = (
        await seedTestEmployee(prisma, {
          tenantId: otherTenantId,
          name: 'Foreign',
          role: 'MECHANIC',
        })
      ).id;
    });
    await runWithTenantContext(tenantId, async () => {
      ownerToken = (await member(auth, 'OWNER')).token;
      const tech = await member(auth, 'TECH');
      techToken = tech.token;
      techEmployeeId = (
        await seedTestEmployee(prisma, {
          tenantId,
          name: 'Tech',
          role: 'MECHANIC',
          userId: tech.userId,
        })
      ).id;
      // 13:00-21:00 and 22:00-23:00 UTC on a past day: 1 h rest.
      for (const [type, time] of [
        ['CLOCK_IN', '05:00'],
        ['CLOCK_OUT', '18:00'],
        ['CLOCK_IN', '19:00'],
        ['CLOCK_OUT', '20:00'],
      ] as const) {
        await prisma.attendanceEvent.create({
          data: {
            tenant_id: tenantId,
            employee_id: techEmployeeId,
            type,
            occurred_at: new Date(`2026-03-10T${time}:00Z`),
          },
        });
      }
    });
  });

  afterAll(async () => {
    for (const id of [tenantId, otherTenantId]) {
      if (id) await cleanupTestTenantGraph(prisma, id);
    }
    await teardownTestApp(app);
  });

  const day = 'from=2026-03-10&to=2026-03-10';

  it('shows rest, daily work and break hints to the owner and the employee', async () => {
    const owner = await get(
      ownerToken,
      `/api/hr/attendance/hints?${day}&employeeId=${techEmployeeId}`,
    ).expect(200);
    expect(owner.body[0].hints.map((h: { kind: string }) => h.kind)).toEqual([
      'DAILY_WORK',
      'REST',
    ]);
    const own = await get(
      techToken,
      `/api/hr/me/attendance/hints?${day}`,
    ).expect(200);
    expect(own.body).toEqual(owner.body);
  });

  it('stores tenant limits and youth dates, and applies them', async () => {
    const before = await get(ownerToken, '/api/hr/attendance/rules').expect(
      200,
    );
    expect(before.body.adult.dailyMaxMinutes).toBe(720);
    const saved = await put(ownerToken, {
      adult: {
        ...before.body.adult,
        dailyMaxMinutes: 900,
        restMinMinutes: null,
      },
      youthEmployees: [{ employeeId: techEmployeeId, youthUntil: null }],
    }).expect(200);
    expect(saved.body.adult.dailyMaxMinutes).toBe(900);
    const hints = await get(
      ownerToken,
      `/api/hr/attendance/hints?${day}`,
    ).expect(200);
    expect(hints.body[0].hints).toEqual([]);

    const youth = await put(ownerToken, {
      youthEmployees: [
        { employeeId: techEmployeeId, youthUntil: '2027-01-01' },
      ],
    }).expect(200);
    expect(youth.body.youthEmployees).toEqual([
      { employeeId: techEmployeeId, youthUntil: '2027-01-01' },
    ]);
    const reset = await put(ownerToken, { adult: null }).expect(200);
    expect(reset.body.adult.dailyMaxMinutes).toBe(720);
  });

  it('keeps another tenant out', async () => {
    await get(
      ownerToken,
      `/api/hr/attendance/hints?${day}&employeeId=${foreignEmployeeId}`,
    ).expect(404);
    await put(ownerToken, {
      youthEmployees: [
        { employeeId: foreignEmployeeId, youthUntil: '2027-01-01' },
      ],
    }).expect(404);
  });

  it('answers TECH with 403 on the tenant routes', async () => {
    await get(techToken, '/api/hr/attendance/rules').expect(403);
    await get(techToken, `/api/hr/attendance/hints?${day}`).expect(403);
    await put(techToken, { adult: null }).expect(403);
  });
});
