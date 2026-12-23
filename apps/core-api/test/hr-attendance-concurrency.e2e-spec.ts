import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { lockEmployeeAttendance } from '../src/hr/hr-attendance-lock.js';
import { HrAttendanceSchedulerService } from '../src/hr/hr-attendance-scheduler.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { waitForBlockedLock } from './helpers/pg-lock-wait.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const HOUR_MS = 60 * 60 * 1000;
const CREW = 20;

/**
 * AUT-3003: with only a few rows in attendance_events, Serializable isolation aborted writes of unrelated
 * employees. Each test starts from a fresh tenant, so the table stays small.
 */
describe('Attendance concurrency per employee (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let ownerHeader: string;

  const seedCrew = (count: number) =>
    runWithTenantContext(tenantId, async () => {
      const ids: string[] = [];
      for (let i = 0; i < count; i++) {
        const employee = await seedTestEmployee(basePrisma, {
          tenantId,
          name: `Mechanic ${i}`,
          role: 'MECHANIC',
        });
        ids.push(employee.id);
      }
      return ids;
    });

  const clockIn = (employeeId: string) =>
    request(app.getHttpServer())
      .post('/api/hr/attendance')
      .set('Authorization', ownerHeader)
      .send({ employeeId, type: 'CLOCK_IN' });

  const events = (employeeId?: string) =>
    runWithTenantContext(tenantId, () =>
      basePrisma.attendanceEvent.findMany({
        where: {
          tenant_id: tenantId,
          ...(employeeId ? { employee_id: employeeId } : {}),
        },
      }),
    );

  beforeAll(async () => {
    app = await createE2eApp();
    await app.listen(0);
    basePrisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    const tenant = await createTestTenant(basePrisma, 'aut3003');
    tenantId = tenant.tenantId;
    ownerHeader = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'OWNER',
    );
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app);
  });

  it('shift-close run closes all 20 open shifts of a small table', async () => {
    const crew = await seedCrew(CREW);
    const runAt = new Date();
    await runWithTenantContext(tenantId, () =>
      basePrisma.attendanceEvent.createMany({
        data: crew.map((employee_id) => ({
          tenant_id: tenantId,
          employee_id,
          type: 'CLOCK_IN' as const,
          source: 'SELF' as const,
          occurred_at: new Date(runAt.getTime() - 15 * HOUR_MS),
        })),
      }),
    );

    await app.get(HrAttendanceSchedulerService).run(runAt);

    const closed = (await events()).filter(
      (e) => e.source === 'AUTO_SHIFT_CLOSE',
    );
    expect(new Set(closed.map((e) => e.employee_id))).toEqual(new Set(crew));
    expect(closed).toHaveLength(CREW);
  });

  it('accepts 20 simultaneous clock-ins of different employees', async () => {
    const crew = await seedCrew(CREW);

    const responses = await Promise.all(crew.map((id) => clockIn(id)));

    expect(responses.map((r) => r.status)).toEqual(crew.map(() => 201));
    expect(await events()).toHaveLength(CREW);
  });

  it('accepts only one of several simultaneous clock-ins of the same employee', async () => {
    const [employeeId] = await seedCrew(1);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => clockIn(employeeId)),
    );

    expect(responses.map((r) => r.status).sort()).toEqual([
      201, 409, 409, 409, 409,
    ]);
    expect(await events(employeeId)).toHaveLength(1);
  });

  it('holds back only the employee whose lock is taken', async () => {
    const [locked, free] = await seedCrew(2);
    let release: () => void = () => undefined;
    let taken: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    const holding = new Promise<void>((resolve) => (taken = resolve));
    const holder = runWithTenantContext(tenantId, () =>
      basePrisma.$transaction(
        async (tx) => {
          await lockEmployeeAttendance(tx, tenantId, locked);
          taken();
          await released;
        },
        { timeout: 30_000 },
      ),
    );
    await holding;

    const waiting = clockIn(locked).then((response) => response);
    await waitForBlockedLock(basePrisma);
    await clockIn(free).expect(201);
    expect(await events(locked)).toHaveLength(0);

    release();
    await holder;
    expect((await waiting).status).toBe(201);
  });
});
