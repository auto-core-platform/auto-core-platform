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

describe('Employee deactivation vs. attendance (AUT-2590, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let fixtureTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let ownerToken: string;
  let techToken: string;
  let techEmployeeId: string;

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
    basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);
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
});
