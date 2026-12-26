import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import type { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { grantDemoSignIn } from './helpers/demo-sign-in-grant.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Employee deactivation vs. attendance (AUT-2590, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let systemPrisma: SystemPrismaService;
  let authService: AuthService;
  let tenantId: string;
  let fixtureTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let ownerToken: string;
  let techToken: string;
  let techEmployeeId: string;
  const demoCleanups: Array<() => Promise<void>> = [];

  async function newEmployee(name: string): Promise<string> {
    return runWithTenantContext(tenantId, async () => {
      const employee = await seedTestEmployee(basePrisma, {
        tenantId,
        name,
        role: 'SERVICE_ADVISOR',
      });
      return employee.id;
    });
  }

  function punch(employeeId: string, type: string, note?: string) {
    return request(app.getHttpServer())
      .post('/api/hr/attendance')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ employeeId, type, ...(note ? { note } : {}) });
  }

  function deactivate(employeeId: string) {
    return request(app.getHttpServer())
      .patch(`/api/employees/${employeeId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ isActive: false });
  }

  async function isActive(employeeId: string): Promise<boolean> {
    const row = await runWithTenantContext(tenantId, () =>
      basePrisma.employee.findFirstOrThrow({
        where: { id: employeeId, tenant_id: tenantId },
        select: { is_active: true },
      }),
    );
    return row.is_active;
  }

  beforeAll(async () => {
    app = await createE2eApp();
    stubFirebaseAdminAuthForCustomClaimsE2e();
    basePrisma = app.get<PrismaService>(PrismaService);
    systemPrisma = app.get<SystemPrismaService>(SystemPrismaService);
    authService = app.get<AuthService>(AuthService);
    fixtureTenant = await createTestTenant(basePrisma, 'hr-deact');
    tenantId = fixtureTenant.tenantId;

    await runWithTenantContext(tenantId, async () => {
      const ownerUid = `e2e-owner-deact-${Date.now()}`;
      const ownerUser = await basePrisma.user.create({
        data: {
          firebaseUid: ownerUid,
          email: `e2e-owner-deact-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: ownerUser.id,
        role: 'OWNER',
      });
      ownerToken = authService.createTestToken({
        sub: ownerUid,
        email: ownerUser.email,
        tenantId,
        role: 'OWNER',
      });

      const techUid = `e2e-tech-deact-${Date.now()}`;
      const techUser = await basePrisma.user.create({
        data: {
          firebaseUid: techUid,
          email: `e2e-tech-deact-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: techUser.id,
        role: 'TECH',
      });
      techToken = authService.createTestToken({
        sub: techUid,
        email: techUser.email,
        tenantId,
        role: 'TECH',
      });
      const tech = await seedTestEmployee(basePrisma, {
        tenantId,
        name: 'Deact Tech',
        role: 'MECHANIC',
        userId: techUser.id,
      });
      techEmployeeId = tech.id;
    });
  });

  afterAll(async () => {
    for (const cleanup of demoCleanups) {
      await cleanup();
    }
    if (fixtureTenant) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app);
  });

  it.each([
    ['CLOCKED_IN', []],
    ['PAUSED', ['PAUSE']],
    ['AT_DOCTOR', ['DOCTOR']],
  ])(
    'rejects deactivating an employee who is %s with 409 EMPLOYEE_CLOCKED_IN',
    async (_state, extra) => {
      const id = await newEmployee(`Deact ${_state}`);
      await punch(id, 'CLOCK_IN').expect(201);
      for (const type of extra) {
        await punch(id, type).expect(201);
      }

      const res = await deactivate(id).expect(409);

      expect(res.body.code).toBe('EMPLOYEE_CLOCKED_IN');
      expect(await isActive(id)).toBe(true);
    },
  );

  it('rejects DELETE (soft deactivation) of a CLOCKED_IN employee with 409 EMPLOYEE_CLOCKED_IN', async () => {
    const id = await newEmployee('Deact delete clocked in');
    await punch(id, 'CLOCK_IN').expect(201);

    const res = await request(app.getHttpServer())
      .delete(`/api/employees/${id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(409);

    expect(res.body.code).toBe('EMPLOYEE_CLOCKED_IN');
    expect(await isActive(id)).toBe(true);
  });

  it('deactivates a clocked-out employee (200)', async () => {
    const id = await newEmployee('Deact clocked out');
    await punch(id, 'CLOCK_IN').expect(201);
    await punch(id, 'CLOCK_OUT').expect(201);

    await deactivate(id).expect(200);

    expect(await isActive(id)).toBe(false);
  });

  it('deactivates an employee without any attendance (200)', async () => {
    const id = await newEmployee('Deact never clocked');
    await deactivate(id).expect(200);
    expect(await isActive(id)).toBe(false);
  });

  it('legacy: an admin can read the clock and clock out an inactive employee with an open shift', async () => {
    const id = await newEmployee('Deact legacy');
    await punch(id, 'CLOCK_IN').expect(201);
    await runWithTenantContext(tenantId, () =>
      basePrisma.employee.updateMany({
        where: { id, tenant_id: tenantId },
        data: { is_active: false },
      }),
    );

    const clock = await request(app.getHttpServer())
      .get(`/api/hr/attendance/${id}/clock`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(clock.body.state).toBe('CLOCKED_IN');

    const out = await punch(id, 'CLOCK_OUT').expect(201);
    expect(out.body.state).toBe('CLOCKED_OUT');

    await punch(id, 'CLOCK_IN').expect(404);
  });

  it('legacy: an inactive linked employee cannot punch themselves (403) and TECH cannot use the manager path (403)', async () => {
    await runWithTenantContext(tenantId, () =>
      basePrisma.employee.updateMany({
        where: { id: techEmployeeId, tenant_id: tenantId },
        data: { is_active: false },
      }),
    );

    await request(app.getHttpServer())
      .post('/api/hr/me/clock')
      .set('Authorization', `Bearer ${techToken}`)
      .send({ type: 'CLOCK_IN' })
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/hr/attendance/${techEmployeeId}/clock`)
      .set('Authorization', `Bearer ${techToken}`)
      .expect(403);
  });

  it('legacy: an admin can add a shift and correct an event of an inactive employee', async () => {
    const id = await newEmployee('Deact correction');
    await runWithTenantContext(tenantId, () =>
      basePrisma.employee.updateMany({
        where: { id, tenant_id: tenantId },
        data: { is_active: false },
      }),
    );
    const at = (hour: number) => {
      const d = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
      d.setUTCHours(hour, 0, 0, 0);
      return d.toISOString();
    };

    const shift = await request(app.getHttpServer())
      .post('/api/hr/attendance/shift')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        employeeId: id,
        clockInAt: at(7),
        clockOutAt: at(15),
        note: 'Schicht nachgetragen',
      })
      .expect(201);
    const clockOutId = shift.body.event.id as string;

    const corrected = await request(app.getHttpServer())
      .post(`/api/hr/attendance/${clockOutId}/correct`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ occurredAt: at(14), reason: 'Gegangen um 14 Uhr' })
      .expect(200);

    expect(corrected.body.event.source).toBe('CORRECTION');
    expect(corrected.body.event.correctsEventId).toBe(clockOutId);
    expect(corrected.body.state).toBe('CLOCKED_OUT');
  });

  describe('role change away from MECHANIC (AUT-3050)', () => {
    let seq = 0;

    async function seedMechanicWithOrder() {
      seq += 1;
      return runWithTenantContext(tenantId, async () => {
        const mechanic = await seedTestEmployee(basePrisma, {
          tenantId,
          name: `Role change ${seq}`,
          role: 'MECHANIC',
        });
        const customer = await basePrisma.customer.create({
          data: {
            tenant_id: tenantId,
            type: 'PRIVATE',
            first_name: 'Role',
            last_name: 'Change',
          },
        });
        const vehicle = await basePrisma.vehicle.create({
          data: { tenant_id: tenantId, make: 'VW', model: 'Golf', year: 2020 },
        });
        const order = await basePrisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            order_number: `WO-ROLE-${Date.now()}-${seq}`,
            customer_id: customer.id,
            vehicle_id: vehicle.id,
            mechanic_id: mechanic.id,
            status: 'IN_PROGRESS',
          },
        });
        const task = await basePrisma.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: order.id,
            title: 'Service',
          },
        });
        return { id: mechanic.id, orderId: order.id, taskId: task.id };
      });
    }

    function changeRole(id: string, body: object = {}, token = ownerToken) {
      return request(app.getHttpServer())
        .patch(`/api/employees/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ role: 'SALES', ...body });
    }

    function orderMechanic(orderId: string) {
      return runWithTenantContext(tenantId, async () => {
        const order = await basePrisma.workshopOrder.findFirstOrThrow({
          where: { id: orderId, tenant_id: tenantId },
          select: { mechanic_id: true },
        });
        return order.mechanic_id;
      });
    }

    it('rejects with 409 while labor time is running', async () => {
      const mechanic = await seedMechanicWithOrder();
      await runWithTenantContext(tenantId, () =>
        basePrisma.laborEntry.create({
          data: {
            tenant_id: tenantId,
            workshop_task_id: mechanic.taskId,
            employee_id: mechanic.id,
            started_at: new Date(),
          },
        }),
      );

      const res = await changeRole(mechanic.id, {
        reassignOpenOrdersTo: null,
      }).expect(409);

      expect(res.body.code).toBe('EMPLOYEE_LABOR_RUNNING');
      expect(await orderMechanic(mechanic.orderId)).toBe(mechanic.id);
    });

    it('asks for a decision on open orders, then hands them over', async () => {
      const mechanic = await seedMechanicWithOrder();
      const successor = await seedMechanicWithOrder();

      const res = await changeRole(mechanic.id).expect(409);
      expect(res.body.code).toBe('EMPLOYEE_OPEN_ORDERS_DECISION_REQUIRED');

      const changed = await changeRole(mechanic.id, {
        reassignOpenOrdersTo: successor.id,
      }).expect(200);
      expect(changed.body.role).toBe('SALES');
      expect(changed.body.reassignedOrderIds).toEqual([mechanic.orderId]);
      expect(await orderMechanic(mechanic.orderId)).toBe(successor.id);
    });

    it('forbids TECH from changing the role (403)', async () => {
      const mechanic = await seedMechanicWithOrder();

      await changeRole(
        mechanic.id,
        { reassignOpenOrdersTo: null },
        techToken,
      ).expect(403);

      expect(await orderMechanic(mechanic.orderId)).toBe(mechanic.id);
    });
  });

  describe('Employee login lock/unlock on PATCH /employees/:id (AUT-3043, e2e)', () => {
    let seq = 0;

    async function seedLinkedMember(role: TenantMemberRole, label: string) {
      seq += 1;
      const suffix = `${Date.now()}-${seq}`;
      return runWithTenantContext(tenantId, async () => {
        const firebaseUid = `e2e-lock-${role.toLowerCase()}-${suffix}`;
        const email = `e2e-lock-${role.toLowerCase()}-${suffix}@test.local`;
        const user = await basePrisma.user.create({
          data: { firebaseUid, email },
        });
        await seedTestTenantMember(basePrisma, {
          tenantId,
          userId: user.id,
          role,
        });
        if (role === 'DEMO') {
          demoCleanups.push(
            await grantDemoSignIn(systemPrisma, basePrisma, firebaseUid),
          );
        }
        const token = authService.createTestToken({
          sub: firebaseUid,
          email,
          tenantId,
          role,
        });
        const employee = await seedTestEmployee(basePrisma, {
          tenantId,
          name: label,
          role: 'SALES',
          userId: user.id,
        });
        return { userId: user.id, employeeId: employee.id, token };
      });
    }

    async function getState(employeeId: string, userId: string) {
      return runWithTenantContext(tenantId, async () => {
        const [employee, member] = await Promise.all([
          basePrisma.employee.findFirstOrThrow({
            where: { id: employeeId, tenant_id: tenantId },
            select: { is_active: true },
          }),
          basePrisma.tenantMember.findFirstOrThrow({
            where: { user_id: userId, tenant_id: tenantId },
            select: { is_active: true },
          }),
        ]);
        return {
          employeeActive: employee.is_active,
          memberActive: member.is_active,
        };
      });
    }

    it('locks linked SALES login on PATCH /employees/:id and rejects the old token on GET /api/customers (401/403)', async () => {
      const target = await seedLinkedMember('SALES', 'Sales Lock Target');

      await request(app.getHttpServer())
        .get('/api/customers')
        .set('Authorization', `Bearer ${target.token}`)
        .expect(200);

      const lockRes = await request(app.getHttpServer())
        .patch(`/api/employees/${target.employeeId}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ isActive: false, lockLogin: true })
        .expect(200);

      expect(lockRes.body.isActive).toBe(false);
      expect(lockRes.body.loginActive).toBe(false);

      const afterLock = await request(app.getHttpServer())
        .get('/api/customers')
        .set('Authorization', `Bearer ${target.token}`);
      expect([401, 403]).toContain(afterLock.status);

      expect(await getState(target.employeeId, target.userId)).toEqual({
        employeeActive: false,
        memberActive: false,
      });
    });

    it.each(['SALES', 'TECH', 'ACCOUNTING', 'DEMO'] as const)(
      'forbids %s from locking or unlocking login on PATCH /employees/:id (403) without mutating employee or membership',
      async (callerRole) => {
        const caller = await seedLinkedMember(
          callerRole,
          `Caller ${callerRole}`,
        );
        const target = await seedLinkedMember('SALES', `Target ${callerRole}`);

        await request(app.getHttpServer())
          .patch(`/api/employees/${target.employeeId}`)
          .set('Authorization', `Bearer ${caller.token}`)
          .send({ isActive: false, lockLogin: true })
          .expect(403);

        expect(await getState(target.employeeId, target.userId)).toEqual({
          employeeActive: true,
          memberActive: true,
        });

        await request(app.getHttpServer())
          .patch(`/api/employees/${target.employeeId}`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ isActive: false, lockLogin: true })
          .expect(200);

        await request(app.getHttpServer())
          .patch(`/api/employees/${target.employeeId}`)
          .set('Authorization', `Bearer ${caller.token}`)
          .send({ isActive: true, unlockLogin: true })
          .expect(403);

        expect(await getState(target.employeeId, target.userId)).toEqual({
          employeeActive: false,
          memberActive: false,
        });
      },
    );

    it.each(['OWNER', 'ADMIN'] as const)(
      'allows %s to lock and unlock login on PATCH /employees/:id (200)',
      async (callerRole) => {
        const callerToken =
          callerRole === 'OWNER'
            ? ownerToken
            : (await seedLinkedMember('ADMIN', 'Admin Caller')).token;
        const target = await seedLinkedMember(
          'SALES',
          `Admin Target ${callerRole}`,
        );

        const lockRes = await request(app.getHttpServer())
          .patch(`/api/employees/${target.employeeId}`)
          .set('Authorization', `Bearer ${callerToken}`)
          .send({ isActive: false, lockLogin: true })
          .expect(200);
        expect(lockRes.body.isActive).toBe(false);
        expect(lockRes.body.loginActive).toBe(false);
        expect(await getState(target.employeeId, target.userId)).toEqual({
          employeeActive: false,
          memberActive: false,
        });

        const unlockRes = await request(app.getHttpServer())
          .patch(`/api/employees/${target.employeeId}`)
          .set('Authorization', `Bearer ${callerToken}`)
          .send({ isActive: true, unlockLogin: true })
          .expect(200);
        expect(unlockRes.body.isActive).toBe(true);
        expect(unlockRes.body.loginActive).toBe(true);
        expect(await getState(target.employeeId, target.userId)).toEqual({
          employeeActive: true,
          memberActive: true,
        });
      },
    );
  });
});
