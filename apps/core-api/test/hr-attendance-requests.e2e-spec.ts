import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** A time on a past day, far enough back that no test depends on the time of day. */
function at(daysBack: number, hhmm: string): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysBack);
  return `${d.toISOString().slice(0, 10)}T${hhmm}:00.000Z`;
}

describe('HR attendance correction requests (AUT-3022, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let employeeId: string;
  let colleagueEventId: string;
  /** The audit log names the actor by sign-in id, not by User.id. */
  let ownerUid: string;
  const tokens: Record<'tech' | 'owner' | 'sales' | 'otherOwner', string> = {
    tech: '',
    owner: '',
    sales: '',
    otherOwner: '',
  };

  const send = (
    token: string,
    method: 'get' | 'post',
    path: string,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/hr${path}`)
      .set('Authorization', `Bearer ${token}`);
    return body ? req.send(body) : req;
  };

  async function member(
    tenant: string,
    role: 'TECH' | 'OWNER' | 'SALES',
  ): Promise<{ token: string; userId: string; uid: string }> {
    const uid = `e2e-att-req-${role}-${tenant}`;
    const user = await prisma.user.create({
      data: { firebaseUid: uid, email: `${uid}@test.local` },
    });
    await seedTestTenantMember(prisma, {
      tenantId: tenant,
      userId: user.id,
      role,
    });
    const token = app.get(AuthService).createTestToken({
      sub: uid,
      email: user.email,
      tenantId: tenant,
      role,
    });
    return { token, userId: user.id, uid };
  }

  const event = (
    owner: string,
    type: 'CLOCK_IN' | 'PAUSE' | 'CLOCK_OUT',
    occurredAt: string,
  ) =>
    runWithTenantContext(tenantId, () =>
      prisma.attendanceEvent.create({
        data: {
          tenant_id: tenantId,
          employee_id: owner,
          type,
          occurred_at: new Date(occurredAt),
        },
      }),
    );

  /** One audit row per booked punch, with the reason and the admin who approved. */
  async function expectApprovedAudit(eventIds: string[], reason: string) {
    const rows = await runWithTenantContext(tenantId, () =>
      prisma.auditLog.findMany({
        where: { tenant_id: tenantId, entity_id: { in: eventIds } },
      }),
    );
    expect(rows).toHaveLength(eventIds.length);
    for (const row of rows) {
      expect(row).toMatchObject({
        source: 'ATTENDANCE_REQUEST_APPROVED',
        actor_user_id: ownerUid,
        after: expect.objectContaining({ reason }),
      });
    }
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenantId = (await createTestTenant(prisma, 'hr-att-req')).tenantId;
    otherTenantId = (await createTestTenant(prisma, 'hr-att-req-x')).tenantId;
    await runWithTenantContext(otherTenantId, async () => {
      tokens.otherOwner = (await member(otherTenantId, 'OWNER')).token;
    });
    await runWithTenantContext(tenantId, async () => {
      const tech = await member(tenantId, 'TECH');
      tokens.tech = tech.token;
      const owner = await member(tenantId, 'OWNER');
      tokens.owner = owner.token;
      ownerUid = owner.uid;
      tokens.sales = (await member(tenantId, 'SALES')).token;
      employeeId = (
        await seedTestEmployee(prisma, {
          tenantId,
          name: 'Request Mechanic',
          role: 'MECHANIC',
          userId: tech.userId,
        })
      ).id;
    });
    const colleague = await runWithTenantContext(tenantId, () =>
      seedTestEmployee(prisma, {
        tenantId,
        name: 'Colleague',
        role: 'MECHANIC',
      }),
    );
    colleagueEventId = (await event(colleague.id, 'CLOCK_IN', at(5, '07:00')))
      .id;
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(prisma, tenantId);
    if (otherTenantId) await cleanupTestTenantGraph(prisma, otherTenantId);
    await teardownTestApp(app);
  });

  it('WHEN an employee asks to move a wrong clock-out and the admin approves THEN it is booked with reason and person in the audit', async () => {
    await event(employeeId, 'CLOCK_IN', at(4, '07:00'));
    const out = await event(employeeId, 'CLOCK_OUT', at(4, '18:00'));

    const created = await send(tokens.tech, 'post', '/me/attendance-requests', {
      eventId: out.id,
      occurredAt: at(4, '16:30'),
      reason: 'Forgot to clock out',
    }).expect(201);
    expect(created.body).toMatchObject({
      employeeId,
      status: 'PENDING',
      type: 'CLOCK_OUT',
    });

    const pending = await send(
      tokens.owner,
      'get',
      '/attendance-requests',
    ).expect(200);
    expect(pending.body.map((r: { id: string }) => r.id)).toContain(
      created.body.id,
    );

    await send(
      tokens.owner,
      'post',
      `/attendance-requests/${created.body.id}/approve`,
    ).expect(200);

    const rows = await runWithTenantContext(tenantId, () =>
      prisma.attendanceEvent.findMany({
        where: { tenant_id: tenantId, corrects_event_id: out.id },
      }),
    );
    expect(rows.find((r) => !r.voids_original)).toMatchObject({
      occurred_at: new Date(at(4, '16:30')),
      note: 'Forgot to clock out',
    });
    const audit = await runWithTenantContext(tenantId, () =>
      prisma.auditLog.findFirst({
        where: { tenant_id: tenantId, entity_id: out.id },
        orderBy: { occurred_at: 'desc' },
      }),
    );
    expect(JSON.stringify(audit)).toContain('Forgot to clock out');
    expect(JSON.stringify(audit)).toContain(employeeId);
    expect(audit?.actor_user_id).toBe(ownerUid);

    const mine = await send(
      tokens.tech,
      'get',
      '/me/attendance-requests',
    ).expect(200);
    expect(mine.body[0]).toMatchObject({
      id: created.body.id,
      status: 'APPROVED',
    });

    await send(
      tokens.owner,
      'post',
      `/attendance-requests/${created.body.id}/approve`,
    )
      .expect(409)
      .expect((res) =>
        expect(res.body.code).toBe('ATTENDANCE_REQUEST_DECIDED'),
      );
  });

  it('WHEN a forgotten break is approved THEN break start and return are booked together', async () => {
    await event(employeeId, 'CLOCK_IN', at(3, '07:00'));
    await event(employeeId, 'CLOCK_OUT', at(3, '16:00'));
    const created = await send(tokens.tech, 'post', '/me/attendance-requests', {
      type: 'PAUSE',
      occurredAt: at(3, '12:00'),
      endsAt: at(3, '12:30'),
      reason: 'Forgot the break',
    }).expect(201);

    await send(
      tokens.owner,
      'post',
      `/attendance-requests/${created.body.id}/approve`,
    ).expect(200);

    const day = await send(
      tokens.tech,
      'get',
      `/me/attendance?day=${at(3, '12:00').slice(0, 10)}`,
    ).expect(200);
    expect(day.body.map((e: { type: string }) => e.type)).toEqual([
      'CLOCK_IN',
      'PAUSE',
      'CLOCK_IN',
      'CLOCK_OUT',
    ]);
    await expectApprovedAudit(
      [day.body[1].id, day.body[2].id],
      'Forgot the break',
    );
  });

  it('WHEN a forgotten past shift is requested THEN Kommen alone or Gehen alone is refused and both together are booked', async () => {
    const body = {
      type: 'CLOCK_IN',
      occurredAt: at(10, '07:00'),
      reason: 'No',
    };
    await send(tokens.tech, 'post', '/me/attendance-requests', body)
      .expect(400)
      .expect((res) =>
        expect(res.body.code).toBe('ATTENDANCE_REQUEST_INVALID'),
      );
    await send(tokens.tech, 'post', '/me/attendance-requests', {
      ...body,
      type: 'CLOCK_OUT',
    })
      .expect(409)
      .expect((res) =>
        expect(res.body.code).toBe('ATTENDANCE_SEQUENCE_INVALID'),
      );

    const created = await send(tokens.tech, 'post', '/me/attendance-requests', {
      ...body,
      endsAt: at(10, '15:00'),
      reason: 'Forgot the whole shift',
    }).expect(201);
    await send(
      tokens.owner,
      'post',
      `/attendance-requests/${created.body.id}/approve`,
    ).expect(200);

    const day = await send(
      tokens.tech,
      'get',
      `/me/attendance?day=${at(10, '07:00').slice(0, 10)}`,
    ).expect(200);
    expect(day.body.map((e: { type: string }) => e.type)).toEqual([
      'CLOCK_IN',
      'CLOCK_OUT',
    ]);
    await expectApprovedAudit(
      day.body.map((e: { id: string }) => e.id),
      'Forgot the whole shift',
    );
  });

  it('WHEN only the return from a break is missing on a past day THEN it is requested and booked alone', async () => {
    await event(employeeId, 'CLOCK_IN', at(12, '07:00'));
    await event(employeeId, 'PAUSE', at(12, '12:00'));
    await event(employeeId, 'CLOCK_OUT', at(12, '16:00'));
    const created = await send(tokens.tech, 'post', '/me/attendance-requests', {
      type: 'CLOCK_IN',
      occurredAt: at(12, '12:30'),
      reason: 'Forgot to end the break',
    }).expect(201);
    await send(
      tokens.owner,
      'post',
      `/attendance-requests/${created.body.id}/approve`,
    ).expect(200);

    const day = await send(
      tokens.tech,
      'get',
      `/me/attendance?day=${at(12, '07:00').slice(0, 10)}`,
    ).expect(200);
    expect(day.body.map((e: { type: string }) => e.type)).toEqual([
      'CLOCK_IN',
      'PAUSE',
      'CLOCK_IN',
      'CLOCK_OUT',
    ]);
    await expectApprovedAudit([day.body[2].id], 'Forgot to end the break');
  });

  it('WHEN the requested time does not fit THEN approval fails and the request stays open', async () => {
    await event(employeeId, 'CLOCK_IN', at(8, '07:00'));
    const created = await send(tokens.tech, 'post', '/me/attendance-requests', {
      type: 'CLOCK_OUT',
      occurredAt: at(8, '16:00'),
      reason: 'Forgot to clock out',
    }).expect(201);
    // Booked by the office meanwhile: a second Gehen no longer fits.
    await event(employeeId, 'CLOCK_OUT', at(8, '15:00'));

    await send(
      tokens.owner,
      'post',
      `/attendance-requests/${created.body.id}/approve`,
    ).expect(409);
    const mine = await send(
      tokens.tech,
      'get',
      '/me/attendance-requests',
    ).expect(200);
    expect(mine.body[0]).toMatchObject({ status: 'PENDING' });

    await send(
      tokens.owner,
      'post',
      `/attendance-requests/${created.body.id}/reject`,
      { reason: ' ' },
    ).expect(400);
    const rejected = await send(
      tokens.owner,
      'post',
      `/attendance-requests/${created.body.id}/reject`,
      { reason: 'You were on leave' },
    ).expect(200);
    expect(rejected.body).toMatchObject({
      status: 'REJECTED',
      decisionNote: 'You were on leave',
    });
  });

  it('WHEN an employee names a colleague entry THEN it is not found, and a second request for one entry is refused', async () => {
    await send(tokens.tech, 'post', '/me/attendance-requests', {
      eventId: colleagueEventId,
      occurredAt: at(5, '07:30'),
      reason: 'Not mine',
    }).expect(404);

    const own = await event(employeeId, 'CLOCK_IN', at(2, '07:00'));
    const body = {
      eventId: own.id,
      occurredAt: at(2, '06:30'),
      reason: 'Started earlier',
    };
    await send(tokens.tech, 'post', '/me/attendance-requests', body).expect(
      201,
    );
    await send(tokens.tech, 'post', '/me/attendance-requests', body)
      .expect(409)
      .expect((res) =>
        expect(res.body.code).toBe('ATTENDANCE_REQUEST_PENDING'),
      );
  });

  it('WHEN a non-admin or another tenant reaches for the review list THEN it is refused or empty', async () => {
    const created = await send(tokens.tech, 'post', '/me/attendance-requests', {
      type: 'CLOCK_IN',
      occurredAt: at(6, '07:00'),
      endsAt: at(6, '15:00'),
      reason: 'Forgot the shift',
    }).expect(201);
    const { id } = created.body;

    for (const token of [tokens.tech, tokens.sales]) {
      await send(token, 'get', '/attendance-requests').expect(403);
      await send(token, 'post', `/attendance-requests/${id}/approve`).expect(
        403,
      );
      await send(token, 'post', `/attendance-requests/${id}/reject`, {
        reason: 'no',
      }).expect(403);
    }

    const foreign = await send(
      tokens.otherOwner,
      'get',
      '/attendance-requests',
    ).expect(200);
    expect(foreign.body).toEqual([]);
    await send(
      tokens.otherOwner,
      'post',
      `/attendance-requests/${id}/approve`,
    ).expect(404);
  });
});
