import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { HrAttendanceSchedulerService } from '../src/hr/hr-attendance-scheduler.service.js';
import { MechanicSchedulerService } from '../src/mechanic/mechanic-scheduler.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const HOUR_MS = 60 * 60 * 1000;

/**
 * AUT-3007: both shift-close jobs close a shift only after it was open for
 * more than 14 hours. A night shift started "22:00" (two hours before the run)
 * stays open and can still be ended with Gehen; a forgotten shift started
 * "07:00" (15 hours before the run) is auto-closed. All times are relative to
 * the clock of the run, so the spec is stable across the UTC midnight boundary.
 */
describe('Shift-close scheduler 14-hour rule (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantId: string;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let ownerHeader: string;
  let nightEmployeeId: string;
  let forgottenEmployeeId: string;
  let nightEntryId: string;
  let forgottenEntryId: string;
  let lateEntryId: string;
  let runAt: Date;

  const ago = (ms: number) => new Date(runAt.getTime() - ms);

  const seedEvent = (
    employeeId: string,
    type: 'CLOCK_IN' | 'PAUSE',
    occurredAt: Date,
  ) =>
    basePrisma.attendanceEvent.create({
      data: {
        tenant_id: tenantId,
        employee_id: employeeId,
        type,
        source: 'SELF',
        occurred_at: occurredAt,
      },
    });

  const punch = (employeeId: string, type: 'CLOCK_IN' | 'CLOCK_OUT') =>
    request(app.getHttpServer())
      .post('/api/hr/attendance')
      .set('Authorization', ownerHeader)
      .send({ employeeId, type, note: 'Gehen' });

  const events = (employeeId: string) =>
    runWithTenantContext(tenantId, () =>
      basePrisma.attendanceEvent.findMany({
        where: { tenant_id: tenantId, employee_id: employeeId },
        orderBy: { occurred_at: 'asc' },
      }),
    );

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'shift-close');
    tenantId = tenant.tenantId;
    ownerHeader = await createMemberBearer(
      basePrisma,
      authService,
      tenant,
      'OWNER',
    );
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    runAt = new Date();

    await runWithTenantContext(tenantId, async () => {
      const night = await seedTestEmployee(basePrisma, {
        tenantId,
        name: 'Night Mechanic',
        role: 'MECHANIC',
      });
      const forgotten = await seedTestEmployee(basePrisma, {
        tenantId,
        name: 'Forgotten Mechanic',
        role: 'MECHANIC',
      });
      // No attendance shift: only the mechanic job can close its labor entry.
      const laborOnly = await seedTestEmployee(basePrisma, {
        tenantId,
        name: 'Labor Only Mechanic',
        role: 'MECHANIC',
      });
      nightEmployeeId = night.id;
      forgottenEmployeeId = forgotten.id;

      // Night shift: Kommen 2 h before the run.
      await seedEvent(night.id, 'CLOCK_IN', ago(2 * HOUR_MS));
      // Forgotten shift: Kommen 15 h before the run, with a pause and return
      // later in the shift (latest event only 9.5 h old).
      await seedEvent(forgotten.id, 'CLOCK_IN', ago(15 * HOUR_MS));
      await seedEvent(forgotten.id, 'PAUSE', ago(10 * HOUR_MS));
      await seedEvent(forgotten.id, 'CLOCK_IN', ago(9.5 * HOUR_MS));

      const customer = await basePrisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Shift',
          last_name: 'Close',
          email: `e2e-shift-close-${Date.now()}@example.com`,
          type: 'PRIVATE',
        },
      });
      const vehicle = await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'BMW',
          model: '320d',
          year: 2022,
          vin: `VIN-SHIFT-${Date.now()}`,
          customer_id: customer.id,
        },
      });
      const order = await basePrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `WO-SHIFT-${Date.now()}`,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
          odometer: 80000,
          fuel_level: 60,
          status: 'INTAKE',
        },
      });
      const makeEntry = async (
        employeeId: string,
        title: string,
        startedAt: Date,
        sequence = 1,
      ) => {
        const task = await basePrisma.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: order.id,
            title,
            sequence,
            status: 'IN_PROGRESS',
          },
        });
        const entry = await basePrisma.laborEntry.create({
          data: {
            tenant_id: tenantId,
            workshop_task_id: task.id,
            employee_id: employeeId,
            started_at: startedAt,
          },
        });
        return entry.id;
      };
      nightEntryId = await makeEntry(night.id, 'Night job', ago(2 * HOUR_MS));
      forgottenEntryId = await makeEntry(
        laborOnly.id,
        'Forgotten job',
        ago(15 * HOUR_MS),
      );
      // Started 9 h before the run (< 14 h): must still end with the attendance.
      lateEntryId = await makeEntry(
        forgotten.id,
        'Late job',
        ago(9 * HOUR_MS),
        2,
      );
    });

    await app.get(HrAttendanceSchedulerService).run(runAt);
    await app.get(MechanicSchedulerService).run();
  });

  afterAll(async () => {
    if (tenant) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app);
  });

  // Runs first: a later Gehen of the night employee closes their labor entry.
  it('closes a labor entry open for more than 14 hours and keeps a night-shift entry open', async () => {
    const entries = await runWithTenantContext(tenantId, () =>
      basePrisma.laborEntry.findMany({
        where: {
          tenant_id: tenantId,
          id: { in: [nightEntryId, forgottenEntryId] },
        },
      }),
    );
    const night = entries.find((e) => e.id === nightEntryId);
    const forgotten = entries.find((e) => e.id === forgottenEntryId);
    expect(night?.ended_at).toBeNull();
    expect(night?.pause_reason).toBeNull();
    expect(forgotten?.ended_at).toBeInstanceOf(Date);
    expect(forgotten?.pause_reason).toBe('AUTO_SHIFT_CLOSE');
  });

  it('ends order time together with the attendance auto-close, even if the entry started later than the shift', async () => {
    const [late, autoClose] = await runWithTenantContext(tenantId, () =>
      Promise.all([
        basePrisma.laborEntry.findUniqueOrThrow({
          where: { tenant_id_id: { tenant_id: tenantId, id: lateEntryId } },
        }),
        basePrisma.attendanceEvent.findFirstOrThrow({
          where: {
            tenant_id: tenantId,
            employee_id: forgottenEmployeeId,
            source: 'AUTO_SHIFT_CLOSE',
          },
        }),
      ]),
    );
    expect(late.pause_reason).toBe('AUTO_SHIFT_CLOSE');
    expect(late.ended_at).toEqual(autoClose.occurred_at);
  });

  it('keeps the night shift open and lets Gehen succeed afterwards', async () => {
    const before = await events(nightEmployeeId);
    expect(before.map((e) => e.type)).toEqual(['CLOCK_IN']);

    const res = await punch(nightEmployeeId, 'CLOCK_OUT').expect(201);

    expect(res.body.state).toBe('CLOCKED_OUT');
    const after = await events(nightEmployeeId);
    expect(after.map((e) => e.source)).not.toContain('AUTO_SHIFT_CLOSE');
  });

  it('auto-closes a forgotten shift counted from its start, despite a later pause and return', async () => {
    const forgotten = await events(forgottenEmployeeId);
    const autoClose = forgotten.filter((e) => e.source === 'AUTO_SHIFT_CLOSE');
    expect(autoClose).toHaveLength(1);
    expect(autoClose[0].type).toBe('CLOCK_OUT');

    // Next morning Kommen is accepted (no 409 because the shift is closed).
    const res = await punch(forgottenEmployeeId, 'CLOCK_IN').expect(201);
    expect(res.body.state).toBe('CLOCKED_IN');
  });
});
