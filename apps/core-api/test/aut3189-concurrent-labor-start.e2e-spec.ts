import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, WorkshopTaskStatus } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const MIGRATION = resolve(
  process.cwd(),
  'prisma/migrations/20261222100000_aut3189_one_open_labor_entry/migration.sql',
);
const INDEX = 'labor_entries_one_open_per_employee_key';
const HOUR_MS = 60 * 60 * 1000;

describe('AUT-3189 parallel start/resume books one open time (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let mechanicId: string;
  let orderId: string;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.listen(0);
    basePrisma = app.get(PrismaService);

    ({ tenantId } = await createTestTenant(basePrisma, 'aut3189'));
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);

    const firebaseUid = `e2e-aut3189-${Date.now()}`;
    const user = await basePrisma.user.create({
      data: { firebaseUid, email: `${firebaseUid}@workshop.local` },
    });
    userId = user.id;
    await seedTestTenantMember(basePrisma, {
      tenantId,
      userId,
      role: 'TECH',
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: userId,
        site_id: siteId,
        is_active: true,
      },
    });
    await basePrisma.user.update({
      where: { id: userId },
      data: { active_site_id: siteId },
    });
    token = app.get(AuthService).createTestToken({
      sub: firebaseUid,
      email: user.email,
      tenantId,
      role: 'TECH',
    });

    const mechanic = await prisma.employee.create({
      data: {
        tenant_id: tenantId,
        name: 'Parallel Mechanic',
        role: 'MECHANIC',
        is_active: true,
        user_id: userId,
      },
    });
    mechanicId = mechanic.id;
    await prisma.attendanceEvent.create({
      data: {
        tenant_id: tenantId,
        employee_id: mechanicId,
        type: 'CLOCK_IN',
        source: 'SELF',
        occurred_at: new Date(Date.now() - HOUR_MS),
      },
    });

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Parallel',
        last_name: 'Customer',
        email: `aut3189-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'BMW',
        model: '320d',
        year: 2022,
        vin: `VIN-3189-${Date.now()}`,
        customer_id: customer.id,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-3189-${Date.now()}`,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        mechanic_id: mechanicId,
        odometer: 80000,
        fuel_level: 60,
        status: 'INTAKE',
      },
    });
    orderId = order.id;
  });

  afterEach(async () => {
    await prisma.laborEntry.updateMany({
      where: { tenant_id: tenantId, ended_at: null },
      data: { ended_at: new Date() },
    });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    if (userId) await basePrisma.user.deleteMany({ where: { id: userId } });
    await teardownTestApp(app, basePrisma);
  });

  const createTask = async (status: WorkshopTaskStatus): Promise<string> => {
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        title: `Task ${status}`,
        status,
      },
    });
    return task.id;
  };

  const start = (taskId: string) =>
    request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/start`)
      .set('Authorization', `Bearer ${token}`);

  const openEntries = () =>
    prisma.laborEntry.findMany({
      where: { tenant_id: tenantId, employee_id: mechanicId, ended_at: null },
    });

  it.each([
    ['resume of an interrupted task', WorkshopTaskStatus.IN_PROGRESS],
    ['start of a new task', WorkshopTaskStatus.NOT_STARTED],
  ])('books one time for three parallel requests: %s', async (_n, status) => {
    const taskId = await createTask(status);

    const responses = await Promise.all([
      start(taskId),
      start(taskId),
      start(taskId),
    ]);

    expect(responses.map((r) => r.status).sort()).toEqual([200, 422, 422]);
    for (const loser of responses.filter((r) => r.status === 422)) {
      expect(loser.body).toMatchObject({
        code: 'LABOR_ENTRY_ALREADY_OPEN',
        runningTaskId: taskId,
      });
    }
    expect(await openEntries()).toHaveLength(1);
  });

  it.each([
    ['interrupted tasks', WorkshopTaskStatus.IN_PROGRESS],
    ['new tasks', WorkshopTaskStatus.NOT_STARTED],
  ])('books one time for parallel starts of two %s', async (_n, status) => {
    const taskIds = [await createTask(status), await createTask(status)];

    const responses = await Promise.all(taskIds.map((id) => start(id)));

    const open = await openEntries();
    expect(open).toHaveLength(1);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(responses.find((r) => r.status === 409)?.body).toMatchObject({
      code: 'LABOR_ENTRY_ALREADY_OPEN',
      runningTaskId: open[0].workshop_task_id,
    });
    // The rejected start leaves its task as it was.
    const loserId = taskIds.find((id) => id !== open[0].workshop_task_id);
    const loser = await prisma.workshopTask.findFirstOrThrow({
      where: { id: loserId, tenant_id: tenantId },
    });
    expect(loser.status).toBe(status);
  });

  it('the migration ends surplus open times before it adds the rule', async () => {
    const running = await createTask(WorkshopTaskStatus.IN_PROGRESS);
    const paused = await createTask(WorkshopTaskStatus.PAUSED);
    const [cleanup, createIndex] = readFileSync(MIGRATION, 'utf8')
      .split('\n')
      .filter((line) => !line.startsWith('--'))
      .join('\n')
      .split(';')
      .filter((statement) => statement.trim() !== '');
    const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * HOUR_MS);
    const [stale, kept, twin] = [at(5), at(3), at(2)];
    const rollback = new Error('rollback');
    let result: Array<{ started_at: Date; ended_at: Date | null }> = [];

    const migrate = () =>
      basePrisma.$transaction(async (tx: Prisma.TransactionClient) => {
        // Transactional DDL: the old state exists only inside this rolled-back transaction.
        await tx.$executeRawUnsafe(`DROP INDEX "${INDEX}"`);
        for (const [taskId, startedAt] of [
          [paused, stale],
          [running, kept],
          [running, twin],
        ] as const) {
          await tx.laborEntry.create({
            data: {
              tenant_id: tenantId,
              workshop_task_id: taskId,
              employee_id: mechanicId,
              started_at: startedAt,
            },
          });
        }
        await tx.$executeRawUnsafe(cleanup);
        await tx.$executeRawUnsafe(createIndex);
        result = await tx.laborEntry.findMany({
          where: {
            tenant_id: tenantId,
            employee_id: mechanicId,
            started_at: { in: [stale, kept, twin] },
          },
          orderBy: { started_at: 'asc' },
          select: { started_at: true, ended_at: true },
        });
        throw rollback;
      });

    await expect(runWithTenantContext(tenantId, migrate)).rejects.toBe(
      rollback,
    );

    expect(result).toEqual([
      // Older time on a shelved task ends where the kept one begins.
      { started_at: stale, ended_at: kept },
      { started_at: kept, ended_at: null },
      // A later twin counts no time.
      { started_at: twin, ended_at: twin },
    ]);
  });
});
