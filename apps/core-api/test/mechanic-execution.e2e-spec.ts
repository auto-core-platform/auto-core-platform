import { INestApplication } from '@nestjs/common';
import { Prisma, WorkshopMediaPurpose } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MechanicMediaStorage } from '../src/mechanic/mechanic-media.storage.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestTenantMember,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { REQUEST_PART_DESCRIPTION_MAX_LENGTH } from '../src/mechanic/dto/request-part.dto.js';
import { teardownTestApp } from './test-lifecycle.js';
import { formatLocalDate } from '../src/workshop/workshop-planner.time.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';

/**
 * E2E tests for mechanic execution engine endpoints (ADR-0014 §4–7).
 *
 * Covers:
 *   - Queue & task-detail reads
 *   - Start / pause / resume / complete lifecycle
 *   - Debounced diagnostics save
 *   - Parts request
 *   - Media upload policy generation (MechanicMediaStorage mocked)
 *   - 409 conflict scenarios for start and switch
 *   - Switch flow including 409 → start fallback scenario
 *   - Tenant isolation (mechanic in wrong tenant is rejected)
 */
describe('Mechanic Execution Engine (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let basePrisma: PrismaService;
  let tenantId: string;
  let fixtureTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let mechanicId: string;
  let orderId: string;
  let taskId: string;
  let taskBId: string;
  let taskCId: string;
  let authToken: string;
  let mechanicUserId: string;
  let otherTenantId: string | undefined;
  let otherMechanicUserId: string | undefined;
  let successorUserId: string | undefined;
  let mainSiteId: string;

  const mockMediaStorage: Partial<MechanicMediaStorage> & {
    generateUploadPolicy: jest.Mock;
  } = {
    generateUploadPolicy: jest.fn(),
  };

  beforeAll(async () => {
    process.env.WORKSHOP_MEDIA_BUCKET = 'test-workshop-media-bucket';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MechanicMediaStorage)
      .useValue(mockMediaStorage)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);

    const testTenant = await createTestTenant(basePrisma, 'mech-exec');
    fixtureTenant = testTenant;
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);

    mainSiteId = await resolveTestMainSiteId(basePrisma, tenantId);

    await runWithTenantContext(tenantId, async () => {
      const firebaseUid = `e2e-mech-exec-${Date.now()}`;

      const user = await basePrisma.user.create({
        data: {
          firebaseUid,
          email: `e2e-tech-${Date.now()}@workshop.local`,
        },
      });
      mechanicUserId = user.id;
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: user.id,
        role: 'TECH',
      });

      await basePrisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: mainSiteId,
          is_active: true,
        },
      });
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: mainSiteId },
      });

      authToken = authService.createTestToken({
        sub: firebaseUid,
        email: user.email,
        tenantId,
        role: 'TECH',
      });

      const mechanic = await basePrisma.employee.create({
        data: {
          tenant_id: tenantId,
          name: 'E2E Mechanic',
          role: 'MECHANIC',
          is_active: true,
          user_id: user.id,
        },
      });
      mechanicId = mechanic.id;

      // AUT-1492: starting a task needs an attendance (clocked in).
      await basePrisma.attendanceEvent.create({
        data: {
          tenant_id: tenantId,
          employee_id: mechanic.id,
          type: 'CLOCK_IN',
          source: 'SELF',
          occurred_at: new Date(Date.now() - 60_000),
        },
      });

      const customer = await basePrisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'E2E',
          last_name: 'MechCustomer',
          email: `e2e-mech-${Date.now()}@example.com`,
          type: 'PRIVATE',
        },
      });

      const vehicle = await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'BMW',
          model: '320d',
          year: 2022,
          vin: `VIN-MECH-${Date.now()}`,
          customer_id: customer.id,
        },
      });

      const order = await basePrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: mainSiteId,
          order_number: `WO-MECH-${Date.now()}`,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
          mechanic_id: mechanicId,
          odometer: 80000,
          fuel_level: 60,
          status: 'INTAKE',
        },
      });
      orderId = order.id;

      const taskA = await basePrisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title: 'Oil Change',
          sequence: 1,
          status: 'NOT_STARTED',
        },
      });
      taskId = taskA.id;

      const taskB = await basePrisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title: 'Brake Inspection',
          sequence: 2,
          status: 'NOT_STARTED',
        },
      });
      taskBId = taskB.id;

      const taskC = await basePrisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title: 'Fluid Top-Up',
          sequence: 3,
          status: 'NOT_STARTED',
        },
      });
      taskCId = taskC.id;
    });
  });

  afterAll(async () => {
    if (otherTenantId) {
      await cleanupTestTenantGraph(basePrisma, otherTenantId);
    }
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    if (otherMechanicUserId) {
      await basePrisma.user.deleteMany({ where: { id: otherMechanicUserId } });
    }
    if (successorUserId) {
      await basePrisma.user.deleteMany({ where: { id: successorUserId } });
    }
    if (mechanicUserId) {
      await basePrisma.user.deleteMany({ where: { id: mechanicUserId } });
    }
    await teardownTestApp(app, basePrisma);
  });

  // ─── Queue & Detail ───────────────────────────────────────────────────────

  it('GET /queue returns the mechanic task queue', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/mechanic/queue')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(Array.isArray(res.body.data)).toBe(true);
    const task = res.body.data.find(
      (t: { taskId: string }) => t.taskId === taskId,
    );
    expect(task).toBeDefined();
    expect(task.taskStatus).toBe('NOT_STARTED');
  });

  it('GET /queue lists a SCHEDULED order as planned and a completed task under done today (AUT-3205)', async () => {
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    const now = new Date();
    const scheduled = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: mainSiteId,
        order_number: `WO-PLAN-${Date.now()}`,
        customer_id: order.customer_id,
        vehicle_id: order.vehicle_id,
        mechanic_id: mechanicId,
        odometer: 80000,
        fuel_level: 60,
        status: 'SCHEDULED',
        scheduled_start_at: now,
      },
    });
    await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: scheduled.id,
        title: 'Planned Service',
      },
    });
    const done = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        title: 'Finished Check',
        status: 'DONE',
        sequence: 9,
      },
    });
    await prisma.laborEntry.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: done.id,
        employee_id: mechanicId,
        started_at: new Date(now.getTime() - 30 * 60_000),
        ended_at: now,
      },
    });

    try {
      const res = await request(app.getHttpServer())
        .get('/api/mechanic/queue')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(res.body.planned).toEqual([
        expect.objectContaining({
          orderId: scheduled.id,
          isToday: true,
          carArrived: false,
          taskTitles: ['Planned Service'],
        }),
      ]);
      expect(res.body.doneToday).toEqual([
        expect.objectContaining({ taskId: done.id, bookedMinutes: 30 }),
      ]);
      expect(JSON.stringify(res.body)).not.toContain('MechCustomer');
    } finally {
      await prisma.laborEntry.deleteMany({
        where: { tenant_id: tenantId, workshop_task_id: done.id },
      });
      await prisma.workshopTask.deleteMany({
        where: {
          tenant_id: tenantId,
          OR: [{ id: done.id }, { workshop_order_id: scheduled.id }],
        },
      });
      await prisma.workshopOrder.delete({ where: { id: scheduled.id } });
    }
  });

  it('GET /tasks/:taskId projects the assigned task and rejects an unassigned task for the same technician', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(res.body.taskId).toBe(taskId);
    expect(res.body.taskStatus).toBe('NOT_STARTED');
    // No financial fields
    expect(res.body).not.toHaveProperty('unitPrice');
    expect(res.body).not.toHaveProperty('lineTotal');
    expect(res.body).not.toHaveProperty('totalAmount');

    const unassigned = await runWithTenantContext(tenantId, async () => {
      const { customer_id, vehicle_id, odometer, fuel_level } =
        await basePrisma.workshopOrder.findFirstOrThrow({
          where: { id: orderId, tenant_id: tenantId, site_id: mainSiteId },
          select: {
            customer_id: true,
            vehicle_id: true,
            odometer: true,
            fuel_level: true,
          },
        });
      const order = await basePrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: mainSiteId,
          order_number: `WO-UNASSIGNED-${orderId}`,
          customer_id,
          vehicle_id,
          odometer,
          fuel_level,
          status: 'INTAKE',
        },
      });
      return basePrisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title: 'Unassigned check',
          sequence: 1,
        },
      });
    });
    await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${unassigned.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);
  });

  it('AUT-3207: the workshop note reaches task and queue, internal notes stay in the office', async () => {
    const officeToken = createTestAuthToken(
      app.get<AuthService>(AuthService),
      fixtureTenant,
    );
    const patchOrder = (token: string, body: object) =>
      request(app.getHttpServer())
        .patch(`/api/workshop/orders/${orderId}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);
    const readAsMechanic = async () => {
      const get = (path: string) =>
        request(app.getHttpServer())
          .get(`/api/mechanic/${path}`)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);
      const detail = await get(`tasks/${taskId}`);
      const queue = await get('queue');
      return {
        detail: detail.body,
        card: queue.body.data.find(
          (t: { taskId: string }) => t.taskId === taskId,
        ),
      };
    };

    const empty = await readAsMechanic();
    expect(empty.detail.workshopNote).toBeNull();
    expect(empty.card.hasWorkshopNote).toBe(false);

    await patchOrder(authToken, { workshopNote: 'nope' }).expect(403);
    await patchOrder(officeToken, { workshopNote: 'x'.repeat(2001) }).expect(
      400,
    );
    await patchOrder(officeToken, {
      workshopNote: 'Radschloss im Handschuhfach',
      notes: 'Kulanz 20 Prozent',
    }).expect(200);

    const seen = await readAsMechanic();
    expect(seen.detail.workshopNote).toBe('Radschloss im Handschuhfach');
    expect(seen.card.hasWorkshopNote).toBe(true);
    expect(JSON.stringify(seen)).not.toContain('Kulanz');
    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId, tenant_id: tenantId },
      select: { tenant_id: true, workshop_note: true },
    });
    expect(stored).toEqual({
      tenant_id: tenantId,
      workshop_note: 'Radschloss im Handschuhfach',
    });
  });

  it.each(['queue', 'task detail'])(
    'GET %s rejects non-TECH token with 403',
    async (endpoint) => {
      const adminToken = createTestAuthToken(
        app.get(AuthService),
        fixtureTenant,
      );
      const path =
        endpoint === 'queue'
          ? '/api/mechanic/queue'
          : `/api/mechanic/tasks/${taskId}`;
      await request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(403);
    },
  );

  it('WHEN the office moves an order THEN queue and task show the new day on every task (AUT-3194)', async () => {
    // Future Tuesday and Thursday: a reschedule refuses past and closed days.
    const tuesday = new Date();
    tuesday.setUTCDate(tuesday.getUTCDate() + 14);
    while (tuesday.getUTCDay() !== 2) {
      tuesday.setUTCDate(tuesday.getUTCDate() + 1);
    }
    tuesday.setUTCHours(9, 0, 0, 0);
    const thursday = new Date(tuesday.getTime() + 2 * 86_400_000);
    const oldDay = tuesday.toISOString().slice(0, 10);
    const newDay = thursday.toISOString().slice(0, 10);
    const hourLater = (date: Date) => new Date(date.getTime() + 3_600_000);
    await runWithTenantContext(tenantId, async () => {
      const bay = await basePrisma.bay.create({
        data: { tenant_id: tenantId, site_id: mainSiteId, name: 'Bay 3194' },
      });
      await basePrisma.workshopOrder.update({
        where: { id: orderId, tenant_id: tenantId },
        data: {
          bay_id: bay.id,
          scheduled_start_at: tuesday,
          scheduled_end_at: hourLater(tuesday),
        },
      });
      // Only the first task carries a copy of the old day, as task creation leaves it.
      await basePrisma.workshopTask.update({
        where: { id: taskId, tenant_id: tenantId },
        data: { scheduled_date: new Date(`${oldDay}T00:00:00.000Z`) },
      });
    });

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}`)
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(app.get(AuthService), fixtureTenant)}`,
      )
      .send({ scheduledStartAt: thursday, scheduledEndAt: hourLater(thursday) })
      .expect(200);

    const queue = await request(app.getHttpServer())
      .get('/api/mechanic/queue')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const days = queue.body.data
      .filter((t: { orderId: string }) => t.orderId === orderId)
      .map((t: { scheduledDate: string | null }) => t.scheduledDate);
    expect(days).toEqual([newDay, newDay, newDay]);
    const detail = await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(detail.body.scheduledDate).toBe(newDay);
  });

  // ─── Execution: Start ─────────────────────────────────────────────────────

  it('POST /tasks/:taskId/start transitions task to IN_PROGRESS', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/start`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(res.body.taskStatus).toBe('IN_PROGRESS');
  });

  // ─── Diagnostics ──────────────────────────────────────────────────────────

  it('PATCH /tasks/:taskId/diagnostics saves mechanic notes', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/api/mechanic/tasks/${taskId}/diagnostics`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ mechanicNotes: 'Oil was very dark, filter replaced.' })
      .expect(200);

    expect(res.body.taskId).toBe(taskId);
    expect(res.body.mechanicNotes).toBe('Oil was very dark, filter replaced.');
  });

  it('PATCH /tasks/:taskId/diagnostics accepts empty payload (partial save)', async () => {
    await request(app.getHttpServer())
      .patch(`/api/mechanic/tasks/${taskId}/diagnostics`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({})
      .expect(200);
  });

  // ─── Mechanic finding (AUT-538) ───────────────────────────────────────────

  it('POST /tasks/:taskId/findings creates a pending advisor proposal', async () => {
    await request(app.getHttpServer())
      .patch(`/api/mechanic/tasks/${taskCId}/diagnostics`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ mechanicNotes: 'Coolant hose worn — pilot customer vehicle.' })
      .expect(200);

    const commandId = '51500000-0000-4000-8000-000000000538';
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/findings`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ command_id: commandId, summary: 'Coolant hose' })
      .expect(201);

    expect(res.body.actionType).toBe('workshop_order.mechanic_finding');
    expect(res.body.proposalId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(res.body.traceId).toBe(commandId);

    const replay = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/findings`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ command_id: commandId, summary: 'Coolant hose' })
      .expect(201);

    expect(replay.body.proposalId).toBe(res.body.proposalId);
  });

  // ─── Mechanic finding de-duplication (AUT-1487) ──────────────────────────

  async function createFindingTask(title: string, notes: string) {
    return runWithTenantContext(tenantId, async () => {
      const task = await basePrisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title,
          sequence: 90,
          status: 'NOT_STARTED',
          mechanic_notes: notes,
        },
      });
      return task.id;
    });
  }

  function postFinding(forTaskId: string, commandId: string) {
    return request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${forTaskId}/findings`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ command_id: commandId })
      .expect(201);
  }

  function countPendingFindings(forTaskId: string) {
    return prisma.agentProposal.count({
      where: {
        tenant_id: tenantId,
        action_type: 'workshop_order.mechanic_finding',
        status: 'PENDING',
        payload_json: { path: ['workshop_task_id'], equals: forTaskId },
      },
    });
  }

  it('POST /tasks/:taskId/findings with a new command_id and the same text returns the open proposal', async () => {
    const dedupTaskId = await createFindingTask(
      'Dedup same text',
      'Brake discs below minimum thickness',
    );

    const first = await postFinding(
      dedupTaskId,
      '51500000-0000-4000-8000-000000001487',
    );
    const second = await postFinding(
      dedupTaskId,
      '51500000-0000-4000-8000-000000001488',
    );

    expect(second.body.proposalId).toBe(first.body.proposalId);
    expect(second.body.status).toBe('PENDING');
    expect(second.body.createdAt).toBe(first.body.createdAt);
    expect(await countPendingFindings(dedupTaskId)).toBe(1);
  });

  it('POST /tasks/:taskId/findings with safety_defect records one open defect (AUT-3197)', async () => {
    const safetyTaskId = await createFindingTask(
      'Safety defect',
      'Ball joint on the left is worn out',
    );
    const send = (commandId: string) =>
      request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${safetyTaskId}/findings`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ command_id: commandId, safety_defect: true })
        .expect(201);

    const first = await send('51500000-0000-4000-8000-0000000a3197');
    await send('51500000-0000-4000-8000-0000000b3197');

    const rows = await prisma.workshopSafetyDefect.findMany({
      where: { tenant_id: tenantId, workshop_task_id: safetyTaskId },
    });
    expect(rows).toEqual([
      expect.objectContaining({
        proposal_id: first.body.proposalId,
        workshop_order_id: orderId,
        finding_text: 'Ball joint on the left is worn out',
        customer_informed: null,
      }),
    ]);
  });

  it('POST /tasks/:taskId/findings with changed notes creates a new proposal', async () => {
    const changedTaskId = await createFindingTask(
      'Dedup changed text',
      'Brake discs below minimum thickness',
    );
    const first = await postFinding(
      changedTaskId,
      '51500000-0000-4000-8000-000000001489',
    );

    await request(app.getHttpServer())
      .patch(`/api/mechanic/tasks/${changedTaskId}/diagnostics`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ mechanicNotes: 'Brake discs below minimum, pads worn too' })
      .expect(200);
    const second = await postFinding(
      changedTaskId,
      '51500000-0000-4000-8000-00000000148a',
    );

    expect(second.body.proposalId).not.toBe(first.body.proposalId);
    expect(await countPendingFindings(changedTaskId)).toBe(2);
  });

  it('POST /tasks/:taskId/findings does not reuse a proposal of another tenant', async () => {
    const notes = 'Cross tenant identical text';
    const crossTaskId = await createFindingTask('Dedup cross tenant', notes);
    const foreign = await createTestTenant(basePrisma, 'mech-dedup-foreign');
    try {
      await runWithTenantContext(foreign.tenantId, async () => {
        await basePrisma.agentProposal.create({
          data: {
            tenant_id: foreign.tenantId,
            trace_id: '51500000-0000-4000-8000-00000000148b',
            action_type: 'workshop_order.mechanic_finding',
            status: 'PENDING',
            payload_json: {
              workshop_task_id: crossTaskId,
              finding: {
                text: notes,
                text_sha256: createHash('sha256').update(notes).digest('hex'),
              },
            },
          },
        });
      });

      const res = await postFinding(
        crossTaskId,
        '51500000-0000-4000-8000-00000000148c',
      );

      expect(res.body.traceId).toBe('51500000-0000-4000-8000-00000000148c');
      expect(await countPendingFindings(crossTaskId)).toBe(1);
    } finally {
      await cleanupTestTenantGraph(basePrisma, foreign.tenantId);
    }
  });

  it('GET /tasks/:taskId returns the latest finding with status and text', async () => {
    const detailTaskId = await createFindingTask(
      'Latest finding detail',
      'Wheel bearing play',
    );
    const before = await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${detailTaskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(before.body.latestFinding).toBeNull();

    const sent = await postFinding(
      detailTaskId,
      '51500000-0000-4000-8000-00000000148d',
    );
    const after = await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${detailTaskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(after.body.latestFinding).toMatchObject({
      proposalId: sent.body.proposalId,
      status: 'PENDING',
      text: 'Wheel bearing play',
    });
  });

  it('shows the advisor answer and the customer approval on the task and pushes the decision (AUT-3196)', async () => {
    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);
    const asMechanic = (path: string) =>
      request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
    const decide = (id: string, action: string, body: object) =>
      request(app.getHttpServer())
        .post(`/api/agent-proposals/${id}/${action}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(body)
        .expect(200);

    const rejectedTaskId = await createFindingTask('Answer rejected', 'Belt');
    const rejected = await postFinding(
      rejectedTaskId,
      '51500000-0000-4000-8000-000000003196',
    );
    await decide(rejected.body.proposalId, 'reject', {
      reason: 'Only an oil change',
    });

    const afterReject = await asMechanic(
      `/api/mechanic/tasks/${rejectedTaskId}`,
    );
    expect(afterReject.body.latestFinding).toMatchObject({
      status: 'REJECTED',
      reason: 'Only an oil change',
      customerApproved: false,
    });
    const pushRows = await prisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        event_type: 'WORKSHOP_FINDING_DECIDED',
        source_entity_id: rejectedTaskId,
      },
    });
    expect(pushRows).toEqual([
      expect.objectContaining({
        channel: 'PUSH',
        recipient_user_id: mechanicUserId,
        payload: { decision: 'DECLINED', taskId: rejectedTaskId },
      }),
    ]);

    // The advisor never answers but adds the part by hand and records the approval of the estimate.
    const handTaskId = await createFindingTask('Added by hand', 'Pads');
    await postFinding(handTaskId, '51500000-0000-4000-8000-000000003197');
    await runWithTenantContext(tenantId, async () => {
      const line = await basePrisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: handTaskId,
          type: 'PART',
          item_no: 'PAD-1',
          description: 'Brake pads',
          quantity: 1,
          unit_price: 10,
        },
      });
      const estimate = await basePrisma.workshopEstimate.create({
        data: {
          tenant_id: tenantId,
          site_id: mainSiteId,
          workshop_order_id: orderId,
          estimate_number: 'KV-3196',
          year: new Date().getFullYear(),
        },
      });
      await basePrisma.workshopEstimateVersion.create({
        data: {
          tenant_id: tenantId,
          estimate_id: estimate.id,
          version: 1,
          status: 'APPROVED',
          snapshot: { lines: [{ source_line_id: line.id }] },
        },
      });
    });

    const afterApproval = await asMechanic(`/api/mechanic/tasks/${handTaskId}`);
    expect(afterApproval.body.latestFinding).toMatchObject({
      status: 'PENDING',
      reason: null,
      customerApproved: true,
    });

    const queue = await asMechanic('/api/mechanic/queue');
    const answered = (queue.body.data as Array<Record<string, unknown>>).filter(
      (item) => item.findingAnswered,
    );
    expect(answered.map((item) => item.taskId)).toContain(rejectedTaskId);
  });

  it('WHEN the advisor accepts a text-only finding THEN the mechanic sees the new task on the same order (AUT-4825)', async () => {
    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);
    const sourceTaskId = await createFindingTask(
      'Accepted without lines',
      'Brake hose front left porous',
    );
    await prisma.workshopTask.updateMany({
      where: { id: sourceTaskId, tenant_id: tenantId },
      data: { mechanic_id: mechanicId },
    });
    const sent = await postFinding(
      sourceTaskId,
      '51500000-0000-4000-8000-000000004825',
    );

    const approved = await request(app.getHttpServer())
      .post(`/api/agent-proposals/${sent.body.proposalId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const createdTaskId: string = approved.body.preview_json.created_task_id;

    try {
      const queue = await request(app.getHttpServer())
        .get('/api/mechanic/queue')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(queue.body.data).toContainEqual(
        expect.objectContaining({ taskId: createdTaskId, orderId }),
      );
      const created = await prisma.workshopTask.findFirstOrThrow({
        where: { id: createdTaskId, tenant_id: tenantId },
      });
      expect(created).toMatchObject({
        title: 'Brake hose front left porous',
        mechanic_id: mechanicId,
      });
    } finally {
      // Later cases read the same queue.
      await prisma.workshopTask.deleteMany({
        where: { id: createdTaskId, tenant_id: tenantId },
      });
    }
  });

  it('POST /tasks/:taskId/findings rejects non-TECH token with 403 and writes nothing', async () => {
    const deniedTaskId = await createFindingTask(
      'Finding denied',
      'Should never be proposed',
    );
    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${deniedTaskId}/findings`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ command_id: '51500000-0000-4000-8000-00000000148e' })
      .expect(403);

    expect(
      await prisma.agentProposal.count({
        where: {
          tenant_id: tenantId,
          action_type: 'workshop_order.mechanic_finding',
          payload_json: { path: ['workshop_task_id'], equals: deniedTaskId },
        },
      }),
    ).toBe(0);
  });

  it('POST /tasks/:taskId/findings attaches only GENERAL workshop media', async () => {
    const checkInId = '51500000-0000-4000-8000-000000000558';
    const generalMediaId = '51500000-0000-4000-8000-000000000559';
    const legacyMediaId = '51500000-0000-4000-8000-00000000055c';
    const checkInMediaId = '51500000-0000-4000-8000-00000000055a';

    await runWithTenantContext(tenantId, async () => {
      await basePrisma.workshopCheckIn.create({
        data: {
          id: checkInId,
          tenant_id: tenantId,
          workshop_order_id: orderId,
          status: 'DRAFT',
          revision: 1,
          odometer: 80000,
          fuel_level: 60,
        },
      });

      await basePrisma.workshopMedia.createMany({
        data: [
          {
            id: generalMediaId,
            tenant_id: tenantId,
            workshop_order_id: orderId,
            workshop_task_id: taskCId,
            uploaded_by_employee_id: mechanicId,
            purpose: WorkshopMediaPurpose.GENERAL,
            storage_bucket: 'test-workshop-media-bucket',
            storage_key: `tenants/${tenantId}/orders/${orderId}/tasks/${taskCId}/general.jpg`,
            url_strategy: 'SIGNED',
            mime_type: 'image/jpeg',
            size_bytes: 1024,
            caption: 'pilot customer general photo',
          },
          {
            id: legacyMediaId,
            tenant_id: tenantId,
            workshop_order_id: orderId,
            workshop_task_id: taskCId,
            uploaded_by_employee_id: mechanicId,
            storage_bucket: 'test-workshop-media-bucket',
            storage_key: `tenants/${tenantId}/orders/${orderId}/tasks/${taskCId}/legacy-default.jpg`,
            url_strategy: 'SIGNED',
            mime_type: 'image/jpeg',
            size_bytes: 1536,
            caption: 'pilot customer legacy writer photo',
          },
          {
            id: checkInMediaId,
            tenant_id: tenantId,
            workshop_order_id: orderId,
            workshop_task_id: taskCId,
            check_in_id: checkInId,
            uploaded_by_employee_id: mechanicId,
            purpose: WorkshopMediaPurpose.CHECK_IN,
            storage_bucket: 'test-workshop-media-bucket',
            storage_key: `tenants/${tenantId}/orders/${orderId}/check-in/photo.jpg`,
            url_strategy: 'SIGNED',
            mime_type: 'image/jpeg',
            size_bytes: 2048,
            caption: 'pilot customer check-in photo',
          },
        ],
      });
    });

    await request(app.getHttpServer())
      .patch(`/api/mechanic/tasks/${taskCId}/diagnostics`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ mechanicNotes: 'Visible wear on hose — pilot customer vehicle.' })
      .expect(200);

    const commandId = '51500000-0000-4000-8000-00000000055b';
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/findings`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ command_id: commandId })
      .expect(201);

    const proposal = await runWithTenantContext(tenantId, async () =>
      basePrisma.agentProposal.findFirst({
        where: { id: res.body.proposalId },
        select: { payload_json: true },
      }),
    );

    const payload = proposal?.payload_json as {
      finding?: { media?: Array<{ id: string }> };
    };
    const mediaIds = (payload.finding?.media ?? []).map((item) => item.id);

    expect(mediaIds.sort()).toEqual([generalMediaId, legacyMediaId].sort());
    expect(mediaIds).not.toContain(checkInMediaId);

    const legacyRow = await runWithTenantContext(tenantId, async () =>
      basePrisma.workshopMedia.findFirst({
        where: { id: legacyMediaId },
        select: { purpose: true },
      }),
    );
    expect(legacyRow?.purpose).toBe(WorkshopMediaPurpose.GENERAL);

    // AUT-2415: after the send, the detail lists the sent photos separately (real JSON-path query).
    const detail = await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${taskCId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect((detail.body.sentMediaIds as string[]).sort()).toEqual(
      [generalMediaId, legacyMediaId].sort(),
    );
    expect(detail.body.mediaIds).toEqual([]);
  });

  it('POST /tasks/:taskId/findings rejects submit without saved notes', async () => {
    const freshTask = await runWithTenantContext(tenantId, async () =>
      basePrisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title: 'Finding guard task',
          sequence: 99,
          status: 'NOT_STARTED',
        },
      }),
    );

    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${freshTask.id}/findings`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ command_id: '51500000-0000-4000-8000-000000000539' })
      .expect(422);
  });

  // ─── Parts Request ────────────────────────────────────────────────────────

  it('POST /tasks/:taskId/parts creates a REQUESTED free-text part line', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        itemNo: 'OIL-FILTER-001',
        description: 'Oil filter 2.0 TDI',
        qty: 1,
      })
      .expect(201);

    expect(res.body.itemNo).toBe('OIL-FILTER-001');
    expect(res.body.description).toBe('Oil filter 2.0 TDI');
    expect(res.body.qty).toBe(1);
    expect(res.body.partExecutionStatus).toBe('REQUESTED');
    // No pricing/cost in response
    expect(res.body).not.toHaveProperty('unitPrice');
    expect(res.body).not.toHaveProperty('lineTotal');
  });

  it('POST /tasks/:taskId/parts rejects a huge quantity with 400 PART_REQUEST_QTY_TOO_LARGE, not 500', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ itemNo: 'x', description: 'y', qty: 100000000 })
      .expect(400);

    expect(res.body.code).toBe('PART_REQUEST_QTY_TOO_LARGE');
    expect(res.body.max).toBe(999);
  });

  it.each([
    [
      { itemNo: '   ', description: '   ', qty: 1 },
      'PART_REQUEST_DESCRIPTION_REQUIRED',
    ],
    [
      { itemNo: '', description: '', qty: 1 },
      'PART_REQUEST_DESCRIPTION_REQUIRED',
    ],
    [
      { itemNo: 'X-1', description: '   ', qty: 1 },
      'PART_REQUEST_DESCRIPTION_REQUIRED',
    ],
    [
      {
        itemNo: 'X-1',
        description: 'a'.repeat(REQUEST_PART_DESCRIPTION_MAX_LENGTH + 1),
        qty: 1,
      },
      'PART_REQUEST_DESCRIPTION_TOO_LONG',
    ],
  ])(
    'POST /tasks/:taskId/parts rejects %j with a coded 400 (AUT-2318)',
    async (body, issueCode) => {
      const res = await request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${taskCId}/parts`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body)
        .expect(400);

      expect(res.body.code).toBe('PART_REQUEST_VALIDATION_FAILED');
      expect(res.body.field_issues).toEqual([
        { field: 'description', code: issueCode },
      ]);
    },
  );

  it('POST /tasks/:taskId/parts rejects more than 3 decimal places with 400', async () => {
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ itemNo: 'x', description: 'y', qty: 1.2345 })
      .expect(400);
  });

  it('GET /queue lists a free-text part line with REQUESTED status', async () => {
    const createRes = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        itemNo: 'SEAL-QUEUE-001',
        description: 'Gasket for queue visibility',
        qty: 1,
      })
      .expect(201);

    const queueRes = await request(app.getHttpServer())
      .get('/api/mechanic/queue')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const queueTask = queueRes.body.data.find(
      (entry: { taskId: string }) => entry.taskId === taskCId,
    );
    expect(queueTask).toBeDefined();
    const partLine = queueTask.partLines.find(
      (line: { id: string }) => line.id === createRes.body.id,
    );
    expect(partLine).toMatchObject({
      description: 'Gasket for queue visibility',
      qty: 1,
      partExecutionStatus: 'REQUESTED',
    });
  });

  it('POST /tasks/:taskId/parts links a known part number to the catalog article', async () => {
    const sku = `OF-LINK-${Date.now()}`;
    const article = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku,
        name: 'Oil filter catalog',
        retail_price: 12.5,
      },
    });

    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ itemNo: sku.toLowerCase(), description: 'filter', qty: 1 })
      .expect(201);

    expect(res.body.partExecutionStatus).toBe('PENDING_PICK');
    expect(res.body.itemNo).toBe(sku);
    expect(res.body).not.toHaveProperty('unitPrice');
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: res.body.id, tenant_id: tenantId },
    });
    expect(line.catalog_item_id).toBe(article.id);
    expect(Number(line.unit_price)).toBe(12.5);
  });

  it('POST /tasks/:taskId/parts above the free stock reserves the free stock and leaves the rest a Fehlmenge (AUT-2678)', async () => {
    const stamp = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    const article = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `PARTIAL-${stamp}`,
        name: 'Partial reservation filter',
        retail_price: 12.5,
      },
    });
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: mainSiteId,
        code: `PARTIAL-BIN-${stamp}`,
        name: 'Partial reservation bin',
        type: 'bin',
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: article.id,
        site_id: mainSiteId,
        location_id: bin.id,
        quantity_on_hand: 1,
        quantity_reserved: 0,
      },
    });

    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ itemNo: article.sku, description: 'filter', qty: 2 })
      .expect(201);

    const reservations = await prisma.partsReservation.findMany({
      where: { tenant_id: tenantId, workshop_task_line_item_id: res.body.id },
    });
    expect(reservations).toHaveLength(1);
    expect(reservations[0]).toMatchObject({ kind: 'ON_HAND', status: 'OPEN' });
    expect(Number(reservations[0]?.quantity)).toBe(1);
    const stock = await prisma.inventoryStock.findFirstOrThrow({
      where: { tenant_id: tenantId, catalog_item_id: article.id },
    });
    expect(Number(stock.quantity_reserved)).toBe(1);
    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);
    const availability = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/pick-availability`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(
      availability.body.lines.find(
        (entry: { workshopTaskLineItemId: string }) =>
          entry.workshopTaskLineItemId === res.body.id,
      ),
    ).toMatchObject({ reserved: '1', shortage: '1' });
  });

  it('a mechanic cancels an own open free-text part request and can then complete the task (AUT-4397)', async () => {
    const { task } = await seedStagedPartLine(1);
    // A second task of the same order without the staged line, so only the request blocks it.
    const free = await runWithTenantContext(tenantId, () =>
      basePrisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: task.workshop_order_id,
          title: 'Free-text request',
          sequence: 2,
          status: 'IN_PROGRESS',
        },
      }),
    );
    const requested = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${free.id}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ itemNo: '', description: 'Wiper blade', qty: 1 })
      .expect(201);
    const complete = () =>
      request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${free.id}/complete`)
        .set('Authorization', `Bearer ${authToken}`);
    await complete().expect(409);

    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${free.id}/parts/${requested.body.id}/cancel`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(res.body.blockedByParts).toBe(false);
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: requested.body.id, tenant_id: tenantId },
    });
    expect(line.part_execution_status).toBe('CANCELLED');
    await complete().expect(200);
  });

  it('POST /tasks/:taskId/parts rejects non-TECH token with 403 and writes nothing', async () => {
    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);
    const itemNo = `ADMIN-DENIED-${Date.now()}`;
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/parts`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ itemNo, description: 'Denied', qty: 1 })
      .expect(403);

    const lines = await prisma.workshopTaskLineItem.count({
      where: { tenant_id: tenantId, item_no: itemNo },
    });
    expect(lines).toBe(0);
  });

  it('POST /tasks/:taskId/parts accepts a description-only request as a free-text line (AUT-1484)', async () => {
    const description = `Ölfilter ohne Nummer ${Date.now()}`;
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ description, qty: 1 })
      .expect(201);
    expect(res.body).not.toHaveProperty('unitPrice');
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { tenant_id: tenantId, description },
    });
    expect(line.catalog_item_id).toBeNull();
    expect(line.item_no).toBe('');
  });

  it('PATCH line-items adds, changes and deletes other lines beside an open request without a number (AUT-4399)', async () => {
    const task = await runWithTenantContext(tenantId, async () =>
      basePrisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title: 'Open request replace',
          sequence: 98,
        },
      }),
    );
    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);
    const description = 'Dichtung ohne Nummer';
    const requested = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${task.id}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ description, qty: 2 })
      .expect(201);
    const requestLine = {
      id: requested.body.id as string,
      type: 'PART',
      itemNo: '',
      description,
      qty: 2,
      unitPrice: 0,
    };
    const fee = (itemNo: string, qty = 1) => ({
      type: 'FEE',
      itemNo,
      description: itemNo,
      qty,
      unitPrice: 5,
    });
    const replace = (expectedLineItemsVersion: number, items: object[]) =>
      request(app.getHttpServer())
        .patch(`/api/workshop/orders/${orderId}/tasks/${task.id}/line-items`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ expectedLineItemsVersion, items });
    const lines = () =>
      prisma.workshopTaskLineItem.findMany({
        where: { tenant_id: tenantId, workshop_task_id: task.id },
      });
    const idOf = async (itemNo: string) =>
      (await lines()).find((line) => line.item_no === itemNo)!.id;

    // AUT-4693: a screen opened before the request must not drop it.
    const stale = await replace(0, [fee('KEEP')]).expect(409);
    expect(stale.body.code).toBe('WORKSHOP_LINE_ITEMS_VERSION_CONFLICT');

    await replace(1, [requestLine, fee('KEEP'), fee('DROP')]).expect(200);
    const keep = { ...fee('KEEP', 3), id: await idOf('KEEP') };
    await replace(2, [requestLine, keep]).expect(200);

    expect(await lines()).toHaveLength(2);
    expect(
      (await lines()).find((line) => line.id === requestLine.id),
    ).toMatchObject({
      item_no: '',
      description,
      quantity: new Prisma.Decimal(2),
      part_execution_status: 'REQUESTED',
    });
    expect(
      (await lines()).find((line) => line.id === keep.id)?.quantity,
    ).toEqual(new Prisma.Decimal(3));

    // A normal part line still needs a number, new or stored.
    const noNumber = { ...fee(''), type: 'PART', description: 'No number' };
    await replace(3, [requestLine, keep, noNumber]).expect(400);
    await replace(3, [requestLine, { ...keep, itemNo: '' }]).expect(400);
    expect(await lines()).toHaveLength(2);
  });

  it('GET /tasks/:taskId/part-suggestions returns no prices and rejects non-TECH with 403 (AUT-1484)', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${taskCId}/part-suggestions`)
      .query({ q: 'oil' })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/price/i);

    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);
    await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${taskCId}/part-suggestions`)
      .query({ q: 'oil' })
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
  });

  it('GET /tasks/:taskId/vehicle-file returns technical data and own-site visits without prices or contacts (AUT-3641)', async () => {
    const stamp = Date.now();
    const firstRegistration = new Date(Date.UTC(2016, 2, 15));
    const seeded = await runWithTenantContext(tenantId, async () => {
      const customer = await basePrisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Secret',
          last_name: 'Holder',
          email: `secret-${stamp}@example.com`,
          phone: '+43 660 0000000',
          type: 'PRIVATE',
        },
      });
      const vehicle = await basePrisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'Skoda',
          model: 'Fabia',
          year: 2016,
          engine_code: 'CHZB',
          fuel_type: 'PETROL',
          power_kw: 66,
          first_registration_date: firstRegistration,
          customer_id: customer.id,
        },
      });
      const mainSite = await basePrisma.site.findFirstOrThrow({
        where: { id: mainSiteId, tenant_id: tenantId },
        select: { legal_entity_id: true },
      });
      const otherSite = await basePrisma.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: mainSite.legal_entity_id,
          code: `VF${stamp}`,
          name: `Other ${stamp}`,
        },
      });
      const order = async (
        suffix: string,
        siteId: string,
        status: 'INTAKE' | 'COMPLETED',
        title: string,
      ) =>
        basePrisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            order_number: `WO-VF-${suffix}-${stamp}`,
            customer_id: customer.id,
            vehicle_id: vehicle.id,
            mechanic_id: mechanicId,
            odometer: 61000,
            status,
            tasks: {
              create: {
                title,
                status: status === 'COMPLETED' ? 'DONE' : 'NOT_STARTED',
                line_items: {
                  create: {
                    type: 'LABOR',
                    item_no: 'AW',
                    description: `${title} labor`,
                    quantity: 1,
                    unit_price: 99.99,
                  },
                },
              },
            },
          },
          include: { tasks: true },
        });
      const current = await order('now', mainSiteId, 'INTAKE', 'Current job');
      await order('old', mainSiteId, 'COMPLETED', 'Timing belt');
      await order('far', otherSite.id, 'COMPLETED', 'Foreign site job');
      return { taskId: current.tasks[0].id };
    });

    const url = `/api/mechanic/tasks/${seeded.taskId}/vehicle-file`;
    const res = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(res.body).toMatchObject({
      engineCode: 'CHZB',
      firstRegistrationDate: firstRegistration.toISOString().slice(0, 10),
      fuelType: 'PETROL',
      powerKw: 66,
      visits: [{ odometer: 61000, work: ['Timing belt', 'Timing belt labor'] }],
    });
    expect(res.body.visits).toHaveLength(1);
    expect(JSON.stringify(res.body)).not.toMatch(
      /price|99\.99|secret|660 0000000|customer/i,
    );

    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);
    await request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
  });

  it('GET /tasks/:taskId/check-in returns the vehicle state without signature or customer data (AUT-3936)', async () => {
    const stamp = Date.now();
    const seeded = await runWithTenantContext(tenantId, async () => {
      const base = await basePrisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId, tenant_id: tenantId },
        select: { customer_id: true, vehicle_id: true },
      });
      const order = await basePrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          order_number: `CI-${stamp}`,
          site_id: mainSiteId,
          customer_id: base.customer_id,
          vehicle_id: base.vehicle_id,
          status: 'IN_PROGRESS',
          approval_limit_cents: 123456,
          tasks: {
            create: [
              {
                tenant_id: tenantId,
                title: 'Current job',
                mechanic_id: mechanicId,
                sequence: 1,
              },
            ],
          },
        },
        include: { tasks: true },
      });
      const checkIn = await basePrisma.workshopCheckIn.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          key_count: 2,
          odometer: 61000,
          warning_lights: ['Motorleuchte'],
          signed_by_name: 'Secret Signer',
          damage_markers_json: [],
        },
      });
      return {
        taskId: order.tasks[0].id,
        checkInId: checkIn.id,
      };
    });

    const url = `/api/mechanic/tasks/${seeded.taskId}/check-in`;
    const get = (token: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${token}`);

    // A draft is not the record yet.
    expect((await get(authToken).expect(200)).body).toEqual({ checkIn: null });

    await runWithTenantContext(tenantId, () =>
      basePrisma.workshopCheckIn.updateMany({
        where: { id: seeded.checkInId, tenant_id: tenantId },
        data: {
          status: 'COMPLETED',
          completed_at: new Date(),
          damage_markers_json: [
            {
              id: 'd1',
              zone_id: 'BONNET',
              type: 'SCRATCH',
              note: 'alt',
              media_ids: [],
            },
          ],
        },
      }),
    );

    const res = await get(authToken).expect(200);
    expect(res.body).toEqual({
      checkIn: {
        warningLights: ['Motorleuchte'],
        keyCount: 2,
        odometer: 61000,
        damages: [
          {
            id: 'd1',
            zoneId: 'BONNET',
            type: 'SCRATCH',
            note: 'alt',
            photoUrls: [],
          },
        ],
      },
    });
    expect(JSON.stringify(res.body)).not.toMatch(
      /signature|signer|123456|customer|phone|email/i,
    );

    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);
    await get(adminToken).expect(403);
    // The advisor's check-in stays closed to the mechanic, also for writing.
    const checkInUrl = `/api/workshop/orders/${orderId}/check-in`;
    await request(app.getHttpServer())
      .patch(checkInUrl)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ expected_revision: 1, key_count: 3 })
      .expect(403);
  });

  // ─── Parts handover (AUT-2039) ────────────────────────────────────────────

  /** A task of the assigned mechanic with one catalog part line, fully STAGED in the order's job tote. */
  async function seedStagedPartLine(qty: number, siteId = mainSiteId) {
    return runWithTenantContext(tenantId, async () => {
      const stamp = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
      const order0 = await basePrisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId, tenant_id: tenantId },
        select: { customer_id: true, vehicle_id: true },
      });
      const tote = await basePrisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: `TOTE-${stamp}`,
          name: 'Job tote',
          type: 'staging_tote',
        },
      });
      const article = await basePrisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: `HANDOVER-${stamp}`,
          name: 'Brake pads front',
          cost_price: 10,
          retail_price: 20,
        },
      });
      const order = await basePrisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `WO-HANDOVER-${stamp}`,
          customer_id: order0.customer_id,
          vehicle_id: order0.vehicle_id,
          mechanic_id: mechanicId,
          staging_location_id: tote.id,
          odometer: 80000,
          fuel_level: 60,
          status: 'IN_PROGRESS',
        },
      });
      const task = await basePrisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title: 'Replace brake pads',
          sequence: 1,
          status: 'IN_PROGRESS',
        },
      });
      const line = await basePrisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'STAGED',
          item_no: article.sku,
          description: article.name,
          quantity: qty,
          unit_price: 20,
          catalog_item_id: article.id,
        },
      });
      await basePrisma.inventoryStock.create({
        data: {
          tenant_id: tenantId,
          catalog_item_id: article.id,
          site_id: siteId,
          location_id: tote.id,
          quantity_on_hand: qty,
        },
      });
      const reservation = await basePrisma.partsReservation.create({
        data: {
          tenant_id: tenantId,
          workshop_task_line_item_id: line.id,
          quantity: qty,
          quantity_staged: qty,
          kind: 'ON_HAND',
          status: 'STAGED',
          location_id: tote.id,
          tote_cost_basis: 10,
        },
      });
      return { task, line, reservation };
    });
  }

  const receivePath = (task: string, line: string) =>
    `/api/mechanic/tasks/${task}/parts/${line}/receive`;

  it('POST /tasks/:taskId/parts/:lineItemId/receive books the staged part out, unlocks completion and refuses a second receive', async () => {
    const { task, line, reservation } = await seedStagedPartLine(2);

    const before = await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${task.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(before.body.blockedByParts).toBe(true);
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${task.id}/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);

    const res = await request(app.getHttpServer())
      .post(receivePath(task.id, line.id))
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(res.body.blockedByParts).toBe(false);
    expect(res.body.lineItems[0]).toMatchObject({
      id: line.id,
      partExecutionStatus: 'CONSUMED',
      blocksCompletion: false,
    });
    const updatedLine = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: line.id, tenant_id: tenantId },
    });
    expect(updatedLine.part_execution_status).toBe('CONSUMED');
    const updatedReservation = await prisma.partsReservation.findFirstOrThrow({
      where: { id: reservation.id, tenant_id: tenantId },
    });
    expect(updatedReservation.status).toBe('FULFILLED');
    expect(updatedReservation.quantity_staged).toEqual(new Prisma.Decimal(0));
    expect(updatedReservation.quantity_consumed).toEqual(new Prisma.Decimal(2));
    const ledger = await prisma.inventoryTransaction.findMany({
      where: {
        tenant_id: tenantId,
        parts_reservation_id: reservation.id,
        type: 'WORKSHOP_CONSUMPTION',
      },
    });
    expect(ledger).toHaveLength(1);
    expect(ledger[0].quantity).toEqual(new Prisma.Decimal(-2));

    await request(app.getHttpServer())
      .post(receivePath(task.id, line.id))
      .set('Authorization', `Bearer ${authToken}`)
      .expect(422);

    const complete = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${task.id}/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(complete.body.taskStatus).toBe('DONE');
  });

  it('completing the last task of a fresh order queues no customer ready email (AUT-2624)', async () => {
    // A confirmed customer address and a ready seller: before AUT-2624 this completion queued the email.
    await seedReadySellerAndAccountingProfile(basePrisma, tenantId);
    const { task, line } = await seedStagedPartLine(1);
    await runWithTenantContext(tenantId, async () => {
      const confirmed = await basePrisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Max',
          last_name: 'Muster',
          email: `ready-mech-${Date.now()}@example.test`,
          contact_email_ok: true,
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          type: 'PRIVATE',
        },
      });
      await basePrisma.workshopOrder.updateMany({
        where: { id: task.workshop_order_id, tenant_id: tenantId },
        data: { customer_id: confirmed.id, purpose: 'CUSTOMER_REPAIR' },
      });
    });
    await request(app.getHttpServer())
      .post(receivePath(task.id, line.id))
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const complete = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${task.id}/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(complete.body.taskStatus).toBe('DONE');
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: task.workshop_order_id, tenant_id: tenantId },
      select: { status: true },
    });
    expect(order.status).toBe('COMPLETED');
    expect(
      await prisma.notificationOutbox.count({
        where: {
          workshop_order_id: task.workshop_order_id,
          event_type: 'WORKSHOP_ORDER_READY',
        },
      }),
    ).toBe(0);
  });

  it('POST /tasks/:taskId/parts/:lineItemId/receive rejects non-TECH token with 403 and consumes nothing', async () => {
    const { task, line, reservation } = await seedStagedPartLine(1);
    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);

    await request(app.getHttpServer())
      .post(receivePath(task.id, line.id))
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);

    const unchanged = await prisma.partsReservation.findFirstOrThrow({
      where: { id: reservation.id, tenant_id: tenantId },
    });
    expect(unchanged.quantity_staged).toEqual(new Prisma.Decimal(1));
    expect(unchanged.quantity_consumed).toEqual(new Prisma.Decimal(0));
    const ledger = await prisma.inventoryTransaction.count({
      where: {
        tenant_id: tenantId,
        parts_reservation_id: reservation.id,
        type: 'WORKSHOP_CONSUMPTION',
      },
    });
    expect(ledger).toBe(0);
  });

  describe('back-office issue undo (AUT-2708)', () => {
    const issuePath = (task: string, line: string, suffix: string) =>
      `/api/workshop/orders/${orderIdOf.get(task)}/tasks/${task}/line-items/${line}/${suffix}`;
    const orderIdOf = new Map<string, string>();

    async function seedIssued(qty: number) {
      const seeded = await seedStagedPartLine(qty);
      orderIdOf.set(seeded.task.id, seeded.task.workshop_order_id);
      const adminToken = createTestAuthToken(
        app.get(AuthService),
        fixtureTenant,
      );
      await request(app.getHttpServer())
        .post(issuePath(seeded.task.id, seeded.line.id, 'issue'))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      return { ...seeded, adminToken };
    }

    it('undo-issue books the quantity back once, stages the line again and audits ids only; a second undo books nothing', async () => {
      const { task, line, reservation, adminToken } = await seedIssued(2);
      const undo = () =>
        request(app.getHttpServer())
          .post(issuePath(task.id, line.id, 'undo-issue'))
          .set('Authorization', `Bearer ${adminToken}`);

      await undo().expect(200);

      const restored = await prisma.partsReservation.findFirstOrThrow({
        where: { id: reservation.id, tenant_id: tenantId },
      });
      expect(restored.status).toBe('STAGED');
      expect(restored.quantity_staged).toEqual(new Prisma.Decimal(2));
      expect(restored.quantity_consumed).toEqual(new Prisma.Decimal(0));
      const restoredLine = await prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: line.id, tenant_id: tenantId },
      });
      expect(restoredLine.part_execution_status).toBe('STAGED');
      const stock = await prisma.inventoryStock.findFirstOrThrow({
        where: { tenant_id: tenantId, catalog_item_id: line.catalog_item_id! },
      });
      expect(stock.quantity_on_hand).toEqual(new Prisma.Decimal(2));

      await undo().expect(409);

      const ledger = await prisma.inventoryTransaction.findMany({
        where: {
          tenant_id: tenantId,
          parts_reservation_id: reservation.id,
          type: 'WORKSHOP_CONSUMPTION',
        },
        orderBy: { seq: 'asc' },
      });
      expect(ledger.map((row) => row.quantity.toNumber())).toEqual([-2, 2]);
      expect(ledger[1].reversal_of_transaction_id).toBe(ledger[0].id);

      const audits = await prisma.auditLog.findMany({
        where: {
          tenant_id: tenantId,
          entity_id: line.id,
          source: 'workshop-part-issue-undo',
        },
      });
      expect(audits).toHaveLength(1);
      expect(audits[0].entity_label).toBe(line.id);
      const payload = JSON.stringify([audits[0].before, audits[0].after]);
      expect(payload).not.toContain('Brake pads');
      expect(payload).not.toContain(line.description);
    });

    it('undo-issue on a completed (400) or invoiced (409) order books nothing', async () => {
      for (const [status, http, code] of [
        ['COMPLETED', 400, 'WORKSHOP_PART_UNDO_ORDER_COMPLETED'],
        // Seeded without an invoice, like an order with internal work only.
        ['INVOICED', 409, 'WORKSHOP_ORDER_CLOSED_WITHOUT_INVOICE'],
      ] as const) {
        const { task, line, reservation, adminToken } = await seedIssued(1);
        await runWithTenantContext(tenantId, () =>
          basePrisma.workshopOrder.update({
            where: { id: task.workshop_order_id },
            data: { status },
          }),
        );
        const refused = await request(app.getHttpServer())
          .post(issuePath(task.id, line.id, 'undo-issue'))
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(http);
        expect(refused.body.code).toBe(code);
        const ledger = await prisma.inventoryTransaction.findMany({
          where: { tenant_id: tenantId, parts_reservation_id: reservation.id },
        });
        expect(ledger.map((row) => row.quantity.toNumber())).toEqual([-1]);
      }
    });

    it('undo-issue answers 409 when nothing was issued and 403 for TECH', async () => {
      const { task, line, reservation } = await seedStagedPartLine(1);
      orderIdOf.set(task.id, task.workshop_order_id);
      const adminToken = createTestAuthToken(
        app.get(AuthService),
        fixtureTenant,
      );
      await request(app.getHttpServer())
        .post(issuePath(task.id, line.id, 'undo-issue'))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(409);
      await request(app.getHttpServer())
        .post(issuePath(task.id, line.id, 'undo-issue'))
        .set('Authorization', `Bearer ${authToken}`)
        .expect(403);
      const ledger = await prisma.inventoryTransaction.count({
        where: { tenant_id: tenantId, parts_reservation_id: reservation.id },
      });
      expect(ledger).toBe(0);
    });
  });

  describe('partly issued reservation (AUT-4077)', () => {
    const adminToken = () =>
      createTestAuthToken(app.get(AuthService), fixtureTenant);

    /** Line of 3 pieces with a reservation of 3 on bin stock, nothing picked yet. */
    async function seedReservedLine() {
      const seeded = await seedStagedPartLine(3);
      const { task, line, reservation } = seeded;
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: task.workshop_order_id, tenant_id: tenantId },
      });
      const toteId = order.staging_location_id!;
      const bin = await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: mainSiteId,
          code: `AUT4077-${line.id}`,
          name: 'Source bin',
          type: 'bin',
        },
      });
      await prisma.inventoryStock.updateMany({
        where: { tenant_id: tenantId, location_id: toteId },
        data: { quantity_on_hand: 0 },
      });
      const binStock = await prisma.inventoryStock.create({
        data: {
          tenant_id: tenantId,
          catalog_item_id: line.catalog_item_id!,
          site_id: mainSiteId,
          location_id: bin.id,
          quantity_on_hand: 3,
          quantity_reserved: 3,
        },
      });
      await prisma.partsReservation.update({
        where: { id: reservation.id, tenant_id: tenantId },
        data: { quantity_staged: 0, status: 'OPEN', location_id: bin.id },
      });
      await prisma.workshopTaskLineItem.update({
        where: { id: line.id, tenant_id: tenantId },
        data: { part_execution_status: 'PENDING_PICK' },
      });
      const orderPath = `/api/workshop/orders/${task.workshop_order_id}`;
      const linePath = `${orderPath}/tasks/${task.id}/line-items/${line.id}`;
      const post = (path: string, body?: object) =>
        request(app.getHttpServer())
          .post(path)
          .set('Authorization', `Bearer ${adminToken()}`)
          .send(body);
      return {
        ...seeded,
        orderPath,
        pick: (quantity: number) =>
          post(`${orderPath}/pick-parts`, {
            destinationLocationId: toteId,
            items: [{ workshopTaskLineItemId: line.id, quantity }],
          }).expect(201),
        issue: () => post(`${linePath}/issue`).expect(200),
        undo: () => post(`${linePath}/undo-issue`).expect(200),
        async state() {
          const slice = await prisma.partsReservation.findFirstOrThrow({
            where: { id: reservation.id, tenant_id: tenantId },
          });
          const row = await prisma.workshopTaskLineItem.findFirstOrThrow({
            where: { id: line.id, tenant_id: tenantId },
          });
          const stock = await prisma.inventoryStock.findFirstOrThrow({
            where: { id: binStock.id, tenant_id: tenantId },
          });
          return {
            status: slice.status,
            quantity: slice.quantity.toNumber(),
            staged: slice.quantity_staged.toNumber(),
            consumed: slice.quantity_consumed.toNumber(),
            line: row.part_execution_status,
            reserved: stock.quantity_reserved.toNumber(),
          };
        },
      };
    }

    async function pickListIds(): Promise<string[]> {
      const res = await request(app.getHttpServer())
        .get('/api/workshop/pick-list')
        .query({ pageSize: 100 })
        .set('Authorization', `Bearer ${adminToken()}`)
        .expect(200);
      return res.body.data.map((entry: { id: string }) => entry.id);
    }

    it('WHEN 1 of 3 was issued THEN the other 2 can be picked, issued and the task completed', async () => {
      const flow = await seedReservedLine();

      await flow.pick(1);
      await flow.issue();
      expect(await flow.state()).toEqual({
        status: 'OPEN',
        quantity: 3,
        staged: 0,
        consumed: 1,
        line: 'PENDING_PICK',
        reserved: 2,
      });
      const availability = await request(app.getHttpServer())
        .get(`${flow.orderPath}/pick-availability`)
        .set('Authorization', `Bearer ${adminToken()}`)
        .expect(200);
      expect(availability.body.lines[0]).toMatchObject({ reserved: '2' });
      expect(await pickListIds()).toContain(flow.task.workshop_order_id);

      await flow.pick(2);
      expect(await flow.state()).toMatchObject({
        status: 'STAGED',
        staged: 2,
        line: 'STAGED',
        reserved: 0,
      });
      await flow.issue();
      expect(await flow.state()).toMatchObject({
        status: 'FULFILLED',
        consumed: 3,
        line: 'CONSUMED',
      });
      await request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${flow.task.id}/complete`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
    });

    it('WHEN 1 of 3 lies ready THEN the mechanic sees it in the tote, receives it and the rest stays pickable (AUT-4106)', async () => {
      const flow = await seedReservedLine();
      await flow.pick(1);
      const getTask = () =>
        request(app.getHttpServer())
          .get(`/api/mechanic/tasks/${flow.task.id}`)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);

      const before = await getTask();
      expect(before.body.stagingToteCode).toMatch(/^TOTE-/);
      expect(before.body.lineItems[0]).toMatchObject({
        qty: 3,
        stagedQty: 1,
        unit: 'pcs',
        partExecutionStatus: 'PENDING_PICK',
      });
      const order = await request(app.getHttpServer())
        .get(flow.orderPath)
        .set('Authorization', `Bearer ${adminToken()}`)
        .expect(200);
      expect(order.body.stagingToteCode).toBe(before.body.stagingToteCode);

      const received = await request(app.getHttpServer())
        .post(receivePath(flow.task.id, flow.line.id))
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(received.body.blockedByParts).toBe(true);
      expect(received.body.lineItems[0]).toMatchObject({ consumedQty: 1 });
      expect(received.body.lineItems[0]).not.toHaveProperty('stagedQty');
      expect(await flow.state()).toEqual({
        status: 'OPEN',
        quantity: 3,
        staged: 0,
        consumed: 1,
        line: 'PENDING_PICK',
        reserved: 2,
      });
      const ledger = await prisma.inventoryTransaction.findMany({
        where: {
          tenant_id: tenantId,
          parts_reservation_id: flow.reservation.id,
          type: 'WORKSHOP_CONSUMPTION',
        },
      });
      expect(ledger.map((row) => row.quantity.toNumber())).toEqual([-1]);
      expect(await pickListIds()).toContain(flow.task.workshop_order_id);
    });

    it('WHEN the issue of 1 of 3 is undone THEN 1 is staged, 2 are open and the order stays in the pick list', async () => {
      const flow = await seedReservedLine();
      await flow.pick(1);
      const before = await flow.state();

      await flow.issue();
      await flow.undo();

      expect(await flow.state()).toEqual(before);
      expect(before).toMatchObject({
        status: 'OPEN',
        staged: 1,
        line: 'PENDING_PICK',
        reserved: 2,
      });
      expect(await pickListIds()).toContain(flow.task.workshop_order_id);
    });

    it('WHEN the line is lowered to the issued quantity THEN the reservation and its stock are released', async () => {
      const flow = await seedReservedLine();
      await flow.pick(1);
      await flow.issue();
      const task = await prisma.workshopTask.findFirstOrThrow({
        where: { id: flow.task.id, tenant_id: tenantId },
      });

      await request(app.getHttpServer())
        .patch(`${flow.orderPath}/tasks/${flow.task.id}/line-items`)
        .set('Authorization', `Bearer ${adminToken()}`)
        .send({
          expectedLineItemsVersion: task.line_items_version,
          items: [
            {
              id: flow.line.id,
              type: 'PART',
              itemNo: flow.line.item_no,
              description: flow.line.description,
              catalogItemId: flow.line.catalog_item_id,
              qty: 1,
              unitPrice: 20,
            },
          ],
        })
        .expect(200);

      expect(await flow.state()).toEqual({
        status: 'FULFILLED',
        quantity: 1,
        staged: 0,
        consumed: 1,
        line: 'CONSUMED',
        reserved: 0,
      });
    });

    it('WHEN the repair migration runs over a stuck reservation THEN the rest is open again and a fully staged one stays', async () => {
      const stuck = await seedReservedLine();
      const staged = await seedStagedPartLine(2);
      await prisma.partsReservation.update({
        where: { id: stuck.reservation.id, tenant_id: tenantId },
        data: { status: 'STAGED', quantity_received: 1, quantity_consumed: 1 },
      });
      await prisma.workshopTaskLineItem.update({
        where: { id: stuck.line.id, tenant_id: tenantId },
        data: { part_execution_status: 'STAGED' },
      });
      const statements = readFileSync(
        resolve(
          process.cwd(),
          'prisma/migrations/20261223110000_aut4077_reopen_partly_issued_reservations/migration.sql',
        ),
        'utf8',
      )
        .replace(/--.*$/gm, '')
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean);

      await basePrisma.$transaction(async (tx) => {
        for (const statement of statements) {
          await tx.$executeRawUnsafe(statement);
        }
      });

      expect(await stuck.state()).toMatchObject({
        status: 'OPEN',
        line: 'PENDING_PICK',
      });
      const untouched = await prisma.partsReservation.findFirstOrThrow({
        where: { id: staged.reservation.id, tenant_id: tenantId },
      });
      expect(untouched.status).toBe('STAGED');
    });
  });

  it('POST /tasks/:taskId/parts-receive-all (AUT-2308) books all staged lines of the task; non-TECH token gets 403 and consumes nothing', async () => {
    const { task } = await seedStagedPartLine(1);
    const adminToken = createTestAuthToken(app.get(AuthService), fixtureTenant);
    const path = `/api/mechanic/tasks/${task.id}/parts-receive-all`;

    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${task.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200)
      .expect((r) => expect(r.body.blockedByParts).toBe(true));

    const res = await request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(res.body.blockedByParts).toBe(false);
    await request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(422);
  });

  it('POST /tasks/:taskId/parts rejects missing required fields with 400', async () => {
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskCId}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ itemNo: 'NO-DESCRIPTION', qty: 1 })
      .expect(400);
  });

  // ─── Media Upload Policy ──────────────────────────────────────────────────

  it('POST /tasks/:taskId/media/uploads returns presigned POST policy', async () => {
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const storageKey = `tenants/${tenantId}/orders/${orderId}/tasks/${taskId}/abc123.jpg`;

    mockMediaStorage.generateUploadPolicy.mockResolvedValueOnce({
      uploadUrl: 'https://storage.googleapis.com/test-workshop-media-bucket',
      formFields: {
        key: storageKey,
        'x-goog-algorithm': 'GOOG4-RSA-SHA256',
        'x-goog-signature': 'mock-signature',
      },
      storageBucket: 'test-workshop-media-bucket',
      storageKey,
      expiresAt,
    });

    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/media/uploads`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        mimeType: 'image/jpeg',
        sizeBytes: 512000,
        filename: 'photo.jpg',
      })
      .expect(201);

    expect(res.body.uploadUrl).toBe(
      'https://storage.googleapis.com/test-workshop-media-bucket',
    );
    expect(res.body.storageBucket).toBe('test-workshop-media-bucket');
    expect(res.body.storageKey).toBe(storageKey);
    expect(res.body.formFields).toBeDefined();
    expect(res.body.expiresAt).toBeDefined();
  });

  it('POST /tasks/:taskId/media/uploads rejects unsupported mimeType with 400', async () => {
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/media/uploads`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ mimeType: 'application/pdf', sizeBytes: 10000 })
      .expect(400);
  });

  // ─── Execution: Pause ─────────────────────────────────────────────────────

  it('POST /tasks/:taskId/pause transitions task to WAITING_PARTS', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/pause`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ pauseReason: 'WAITING_PARTS' })
      .expect(200);

    expect(res.body.taskStatus).toBe('WAITING_PARTS');
  });

  it('POST /tasks/:taskId/pause rejects AUTO_SHIFT_CLOSE with 400 (DTO validation)', async () => {
    // AUTO_SHIFT_CLOSE is reserved exclusively for the nightly scheduler
    // (MechanicSchedulerService) to automatically close orphaned labor entries
    // at shift-end. Mechanics must not be able to supply this value directly —
    // it would bypass the scheduler's idempotency checks and corrupt labor history.
    // This tests DTO-level validation before any business logic runs.
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/pause`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ pauseReason: 'AUTO_SHIFT_CLOSE' })
      .expect(400);
  });

  // ─── Execution: Resume ────────────────────────────────────────────────────

  it('POST /tasks/:taskId/start resumes a WAITING_PARTS task', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/start`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(res.body.taskStatus).toBe('IN_PROGRESS');
  });

  // ─── 409: Start conflict (mechanic already has an open labor entry) ───────

  it('POST /tasks/taskBId/start returns 409 when mechanic has an open labor entry', async () => {
    // Task A is still IN_PROGRESS (mechanic has open entry).
    // Trying to start Task B should return 409.
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskBId}/start`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);

    expect(res.body.code).toBe('LABOR_ENTRY_ALREADY_OPEN');
    expect(res.body.runningTaskId).toBe(taskId);
    expect(String(res.body.message)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
  });

  // ─── Switch flow ──────────────────────────────────────────────────────────

  it('POST /tasks/taskBId/switch atomically closes Task A and starts Task B', async () => {
    // Mechanic still has open entry on Task A — switch to Task B.
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskBId}/switch`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ previousPauseReason: 'SWITCHED_TO_HIGHER_PRIORITY' })
      .expect(200);

    expect(res.body.taskId).toBe(taskBId);
    expect(res.body.taskStatus).toBe('IN_PROGRESS');

    // Verify Task A was transitioned (status no longer IN_PROGRESS)
    const taskARes = await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${taskId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(taskARes.body.taskStatus).not.toBe('IN_PROGRESS');
  });

  it('POST /tasks/taskId/switch returns 409 when mechanic has no open labor entry', async () => {
    // Complete Task B first so the mechanic has no open entry.
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskBId}/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    // Now switch should return 409 (no open labor entry to switch from).
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/switch`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ previousPauseReason: 'SWITCHED_TO_HIGHER_PRIORITY' })
      .expect(409);

    expect(res.body.code).toBe('LABOR_ENTRY_NOT_FOUND');
    expect(String(res.body.message)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
  });

  // ─── Execution: Complete ──────────────────────────────────────────────────

  it('POST /tasks/:taskId/complete transitions task to DONE', async () => {
    // Resume Task A first
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/start`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/complete`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(res.body.taskStatus).toBe('DONE');
  });

  // ─── Handover (AUT-3200) ──────────────────────────────────────────────────

  it('WHEN a paused task moves to a colleague THEN the colleague sees predecessor, time and reason and the predecessor gets 404', async () => {
    const task = await runWithTenantContext(tenantId, () =>
      basePrisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title: 'Handover check',
          sequence: 4,
        },
      }),
    );
    const api = (token: string, path: string) =>
      request(app.getHttpServer())
        .get(`/api/mechanic/${path}`)
        .set('Authorization', `Bearer ${token}`);
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${task.id}/start`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${task.id}/pause`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ pauseReason: 'OTHER', pauseNote: 'rechte Seite fehlt noch' })
      .expect(200);

    const own = await api(authToken, 'queue').expect(200);
    expect(
      own.body.data.find((t: { taskId: string }) => t.taskId === task.id)
        .lastPause,
    ).toMatchObject({
      reason: 'OTHER',
      note: 'rechte Seite fehlt noch',
      predecessorName: null,
    });

    const successorToken = await runWithTenantContext(tenantId, async () => {
      const firebaseUid = `e2e-mech-successor-${Date.now()}`;
      const user = await basePrisma.user.create({
        data: { firebaseUid, email: `${firebaseUid}@workshop.local` },
      });
      successorUserId = user.id;
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: user.id,
        role: 'TECH',
      });
      await basePrisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: mainSiteId,
          is_active: true,
        },
      });
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: mainSiteId },
      });
      const successor = await basePrisma.employee.create({
        data: {
          tenant_id: tenantId,
          name: 'E2E Successor',
          role: 'MECHANIC',
          is_active: true,
          user_id: user.id,
        },
      });
      await basePrisma.workshopTask.update({
        where: { id: task.id, tenant_id: tenantId },
        data: { mechanic_id: successor.id },
      });
      return app.get<AuthService>(AuthService).createTestToken({
        sub: firebaseUid,
        email: user.email,
        tenantId,
        role: 'TECH',
      });
    });

    const detail = await api(successorToken, `tasks/${task.id}`).expect(200);
    expect(detail.body.lastPause).toEqual({
      reason: 'OTHER',
      note: 'rechte Seite fehlt noch',
      pausedAt: expect.any(String),
      predecessorName: 'E2E Mechanic',
    });
    await api(authToken, `tasks/${task.id}`).expect(404);
  });

  // ─── Post-completion guards ───────────────────────────────────────────────

  it('POST /tasks/:taskId/parts rejects adding parts to a completed task with 422', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/parts`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ itemNo: 'PART-X', description: 'Should fail', qty: 1 })
      .expect(422);

    expect(res.body.code).toBe('TASK_ALREADY_COMPLETED');
    expect(String(res.body.message)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/i);
  });

  it('POST /tasks/:taskId/start refuses a completed task with TASK_ALREADY_COMPLETED', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/start`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(422);

    expect(res.body.code).toBe('TASK_ALREADY_COMPLETED');
    expect(res.body.code).not.toMatch(/^HTTP_/);
  });

  it('POST /tasks/:taskId/media/uploads rejects upload policy for completed task with 422', async () => {
    await request(app.getHttpServer())
      .post(`/api/mechanic/tasks/${taskId}/media/uploads`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ mimeType: 'image/jpeg', sizeBytes: 1024 })
      .expect(422);
  });

  // ─── AUT-3203: finished work is read-only ────────────────────────────────

  describe('finished records stay as they are (AUT-3203)', () => {
    const auth = () => ({ Authorization: `Bearer ${authToken}` });

    async function seedChecklist(workshopOrderId: string, forTaskId: string) {
      const inspection = await basePrisma.workshopInspection.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: workshopOrderId,
          workshop_task_id: forTaskId,
          title: 'Checklist',
        },
      });
      return basePrisma.workshopInspectionItem.create({
        data: {
          tenant_id: tenantId,
          workshop_inspection_id: inspection.id,
          label_snapshot: 'Brake fluid',
        },
      });
    }

    async function expectRecordRefused(
      forTaskId: string,
      itemId: string,
      status: number,
      code: string,
    ) {
      const url = `/api/mechanic/tasks/${forTaskId}`;
      const checklist = await request(app.getHttpServer())
        .patch(`${url}/checklist`)
        .set(auth())
        .send({ items: [{ id: itemId, passed: false, notes: 'later' }] })
        .expect(status);
      expect(checklist.body.code).toBe(code);
      const notes = await request(app.getHttpServer())
        .patch(`${url}/diagnostics`)
        .set(auth())
        .send({ mechanicNotes: 'later' })
        .expect(status);
      expect(notes.body.code).toBe(code);

      const item = await prisma.workshopInspectionItem.findFirstOrThrow({
        where: { id: itemId, tenant_id: tenantId },
      });
      expect(item).toMatchObject({ passed: null, notes: null });
      const task = await prisma.workshopTask.findFirstOrThrow({
        where: { id: forTaskId, tenant_id: tenantId },
      });
      expect(task.mechanic_notes).not.toBe('later');
    }

    it('WHEN the task is done THEN checklist and notes are refused with TASK_ALREADY_COMPLETED', async () => {
      const item = await runWithTenantContext(tenantId, () =>
        seedChecklist(orderId, taskId),
      );

      await expectRecordRefused(taskId, item.id, 422, 'TASK_ALREADY_COMPLETED');
    });

    it.each(['COMPLETED', 'INVOICED'] as const)(
      'WHEN a %s order still has an open task THEN record, start and part request are refused',
      async (orderStatus) => {
        const { open, item } = await runWithTenantContext(
          tenantId,
          async () => {
            const source = await basePrisma.workshopOrder.findFirstOrThrow({
              where: { id: orderId, tenant_id: tenantId },
              select: { customer_id: true, vehicle_id: true },
            });
            const order = await basePrisma.workshopOrder.create({
              data: {
                tenant_id: tenantId,
                site_id: mainSiteId,
                order_number: `WO-3203-${orderStatus}-${Date.now()}`,
                customer_id: source.customer_id,
                vehicle_id: source.vehicle_id,
                mechanic_id: mechanicId,
                odometer: 1000,
                fuel_level: 50,
                status: orderStatus,
              },
            });
            const open = await basePrisma.workshopTask.create({
              data: {
                tenant_id: tenantId,
                workshop_order_id: order.id,
                title: 'Left open',
                sequence: 1,
                status: 'NOT_STARTED',
              },
            });
            const item = await seedChecklist(order.id, open.id);
            return { open, item };
          },
        );

        await expectRecordRefused(
          open.id,
          item.id,
          409,
          'MECHANIC_ORDER_CLOSED',
        );
        for (const [path, body] of [
          ['start', {}],
          ['parts', { description: 'Too late', qty: 1 }],
        ] as const) {
          const res = await request(app.getHttpServer())
            .post(`/api/mechanic/tasks/${open.id}/${path}`)
            .set(auth())
            .send(body)
            .expect(409);
          expect(res.body.code).toBe('MECHANIC_ORDER_CLOSED');
        }

        const scope = { tenant_id: tenantId, workshop_task_id: open.id };
        expect(await prisma.laborEntry.count({ where: scope })).toBe(0);
        expect(await prisma.workshopTaskLineItem.count({ where: scope })).toBe(
          0,
        );
      },
    );
  });

  // ─── AUT-1492: attendance on start ───────────────────────────────────────

  describe('start while not clocked in (AUT-1492)', () => {
    const clock = (type: 'CLOCK_OUT' | 'PAUSE', offsetMs: number) =>
      runWithTenantContext(tenantId, () =>
        basePrisma.attendanceEvent.create({
          data: {
            tenant_id: tenantId,
            employee_id: mechanicId,
            type,
            source: 'SELF',
            occurred_at: new Date(Date.now() + offsetMs),
          },
        }),
      );
    const lastAttendance = async () =>
      runWithTenantContext(tenantId, () =>
        basePrisma.attendanceEvent.findFirst({
          where: { tenant_id: tenantId, employee_id: mechanicId },
          orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
        }),
      );

    it('refuses the start with MECHANIC_ATTENDANCE_REQUIRED and keeps labor and attendance untouched', async () => {
      await clock('CLOCK_OUT', 1_000);

      const res = await request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${taskCId}/start`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(409);

      expect(res.body.code).toBe('MECHANIC_ATTENDANCE_REQUIRED');
      expect((await lastAttendance())?.type).toBe('CLOCK_OUT');
      const entries = await runWithTenantContext(tenantId, () =>
        basePrisma.laborEntry.count({
          where: { tenant_id: tenantId, workshop_task_id: taskCId },
        }),
      );
      expect(entries).toBe(0);
    });

    it('clocks in and starts in one request with clockIn: true', async () => {
      await clock('CLOCK_OUT', 1_500);
      const clockIns = () =>
        runWithTenantContext(tenantId, () =>
          basePrisma.attendanceEvent.count({
            where: {
              tenant_id: tenantId,
              employee_id: mechanicId,
              type: 'CLOCK_IN',
            },
          }),
        );
      const before = await clockIns();

      const res = await request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${taskCId}/start`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ clockIn: true })
        .expect(200);

      expect(res.body.taskStatus).toBe('IN_PROGRESS');
      expect(res.body.hasOpenLaborEntry).toBe(true);
      expect((await lastAttendance())?.type).toBe('CLOCK_IN');
      expect(await clockIns()).toBe(before + 1);
    });

    it('also refuses the start after a PAUSE punch', async () => {
      await request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${taskCId}/pause`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ pauseReason: 'OTHER' })
        .expect(200);
      await clock('PAUSE', 2_000);

      const res = await request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${taskCId}/start`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(409);

      expect(res.body.code).toBe('MECHANIC_ATTENDANCE_REQUIRED');
    });
  });

  describe('booked vacation blocks the task clock-in (AUT-3004)', () => {
    let leaveTaskId: string;
    let leaveNextTaskId: string;
    let leaveId: string;

    const punch = (type: 'CLOCK_OUT' | 'PAUSE', offsetMs: number) =>
      runWithTenantContext(tenantId, () =>
        basePrisma.attendanceEvent.create({
          data: {
            tenant_id: tenantId,
            employee_id: mechanicId,
            type,
            source: 'SELF',
            occurred_at: new Date(Date.now() + offsetMs),
          },
        }),
      );
    const written = () =>
      runWithTenantContext(tenantId, async () => ({
        attendance: await basePrisma.attendanceEvent.count({
          where: { tenant_id: tenantId, employee_id: mechanicId },
        }),
        openLabor: await basePrisma.laborEntry.findMany({
          where: {
            tenant_id: tenantId,
            employee_id: mechanicId,
            ended_at: null,
          },
          select: { workshop_task_id: true },
        }),
      }));
    const send = (id: string, action: 'start' | 'switch', body: object) =>
      request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${id}/${action}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body);

    beforeAll(async () => {
      // The day the clock-in check looks at: today in the site's zone.
      const site = await runWithTenantContext(tenantId, () =>
        basePrisma.site.findFirstOrThrow({
          where: { id: mainSiteId, tenant_id: tenantId },
        }),
      );
      const today = new Date(
        `${formatLocalDate(new Date(), site.timezone)}T00:00:00Z`,
      );
      await runWithTenantContext(tenantId, async () => {
        await basePrisma.laborEntry.updateMany({
          where: {
            tenant_id: tenantId,
            employee_id: mechanicId,
            ended_at: null,
          },
          data: { ended_at: new Date() },
        });
        const task = (title: string, sequence: number) =>
          basePrisma.workshopTask.create({
            data: {
              tenant_id: tenantId,
              workshop_order_id: orderId,
              title,
              sequence,
            },
          });
        leaveTaskId = (await task('Leave day check', 21)).id;
        leaveNextTaskId = (await task('Leave day switch', 22)).id;
        leaveId = (
          await basePrisma.leaveRequest.create({
            data: {
              tenant_id: tenantId,
              employee_id: mechanicId,
              start_on: today,
              end_on: today,
              minutes_charged: 480,
            },
          })
        ).id;
      });
    });

    afterAll(async () => {
      await runWithTenantContext(tenantId, async () => {
        await basePrisma.laborEntry.updateMany({
          where: {
            tenant_id: tenantId,
            employee_id: mechanicId,
            ended_at: null,
          },
          data: { ended_at: new Date() },
        });
        await basePrisma.leaveRequest.deleteMany({
          where: { id: leaveId, tenant_id: tenantId },
        });
      });
    });

    it('refuses start with clockIn with 409 ATTENDANCE_ON_LEAVE_DAY and writes nothing', async () => {
      await punch('CLOCK_OUT', 5_000);
      const before = await written();

      const res = await send(leaveTaskId, 'start', { clockIn: true }).expect(
        409,
      );

      expect(res.body.code).toBe('ATTENDANCE_ON_LEAVE_DAY');
      expect(await written()).toEqual(before);
    });

    it('lets a mechanic return from a pause with clockIn on the vacation day', async () => {
      await punch('PAUSE', 7_000);

      await send(leaveTaskId, 'start', { clockIn: true }).expect(200);

      expect((await written()).openLabor).toEqual([
        { workshop_task_id: leaveTaskId },
      ]);
    });

    it('refuses switch with clockIn after clocking out and keeps the running time', async () => {
      await punch('CLOCK_OUT', 10_000);
      const before = await written();

      const res = await send(leaveNextTaskId, 'switch', {
        previousPauseReason: 'SWITCHED_TO_HIGHER_PRIORITY',
        clockIn: true,
      }).expect(409);

      expect(res.body.code).toBe('ATTENDANCE_ON_LEAVE_DAY');
      expect(await written()).toEqual(before);
    });
  });

  it.each(['start', 'switch', 'pause'])(
    'POST /tasks/:taskId/%s with clockIn rejects non-TECH token with 403 and writes nothing (AUT-1492, AUT-1501)',
    async (action) => {
      const adminToken = createTestAuthToken(
        app.get(AuthService),
        fixtureTenant,
      );
      const count = () =>
        runWithTenantContext(tenantId, async () => ({
          attendance: await basePrisma.attendanceEvent.count({
            where: { tenant_id: tenantId },
          }),
          labor: await basePrisma.laborEntry.count({
            where: { tenant_id: tenantId },
          }),
        }));
      const before = await count();
      const statusBefore = (
        await runWithTenantContext(tenantId, () =>
          basePrisma.workshopTask.findFirstOrThrow({
            where: { id: taskCId, tenant_id: tenantId },
            select: { status: true },
          }),
        )
      ).status;

      await request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${taskCId}/${action}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          clockIn: true,
          previousPauseReason: 'WAITING_PARTS',
          pauseReason: 'OTHER',
          pauseNote: 'x',
        })
        .expect(403);

      expect(await count()).toEqual(before);
      const taskAfter = await runWithTenantContext(tenantId, () =>
        basePrisma.workshopTask.findFirstOrThrow({
          where: { id: taskCId, tenant_id: tenantId },
          select: { status: true },
        }),
      );
      expect(taskAfter.status).toBe(statusBefore);
    },
  );

  // ─── Tenant isolation ─────────────────────────────────────────────────────

  it('GET /tasks/:taskId returns 404 for a mechanic in a different tenant', async () => {
    const authService = app.get(AuthService);
    const otherTenant = await createTestTenant(basePrisma, 'mech-other');
    otherTenantId = otherTenant.tenantId;

    const otherFirebaseUid = `e2e-tech-other-${Date.now()}`;
    const otherUser = await basePrisma.user.create({
      data: {
        firebaseUid: otherFirebaseUid,
        email: `e2e-other-${Date.now()}@workshop.local`,
      },
    });
    otherMechanicUserId = otherUser.id;
    await seedTestTenantMember(basePrisma, {
      tenantId: otherTenantId,
      userId: otherUser.id,
      role: 'TECH',
    });

    await runWithTenantContext(otherTenantId, async () => {
      await basePrisma.employee.create({
        data: {
          tenant_id: otherTenantId!,
          name: 'Other Tenant Mechanic',
          role: 'MECHANIC',
          is_active: true,
          user_id: otherUser.id,
        },
      });
    });

    const otherToken = authService.createTestToken({
      sub: otherFirebaseUid,
      email: otherUser.email,
      tenantId: otherTenantId,
      role: 'TECH',
    });

    await request(app.getHttpServer())
      .get(`/api/mechanic/tasks/${taskId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
  });

  describe('task photos after a handover (AUT-3208)', () => {
    let photoTaskId: string;
    let unsentId: string;
    let sentId: string;

    const photos = (id: string) => `/api/mechanic/tasks/${id}/media`;
    const asMechanic = (method: 'get' | 'delete', path: string) =>
      request(app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${authToken}`);

    beforeAll(async () => {
      mockMediaStorage.generateSignedReadUrl = jest
        .fn()
        .mockResolvedValue('https://storage.test/read');
      mockMediaStorage.deleteObjectIfExists = jest
        .fn()
        .mockResolvedValue(undefined);
      await runWithTenantContext(tenantId, async () => {
        const predecessor = await basePrisma.employee.create({
          data: {
            tenant_id: tenantId,
            name: 'E2E Predecessor',
            role: 'MECHANIC',
            is_active: true,
          },
        });
        const task = await basePrisma.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: orderId,
            title: 'Handover photos',
            sequence: 90,
            status: 'NOT_STARTED',
            mechanic_id: mechanicId,
          },
        });
        photoTaskId = task.id;
        const createPhoto = (name: string) =>
          basePrisma.workshopMedia.create({
            data: {
              tenant_id: tenantId,
              workshop_order_id: orderId,
              workshop_task_id: photoTaskId,
              uploaded_by_employee_id: predecessor.id,
              storage_bucket: 'test-workshop-media-bucket',
              storage_key: `tenants/${tenantId}/orders/${orderId}/tasks/${photoTaskId}/${name}.jpg`,
              url_strategy: 'SIGNED',
              mime_type: 'image/jpeg',
              size_bytes: 1024,
            },
          });
        sentId = (await createPhoto('sent')).id;
        unsentId = (await createPhoto('unsent')).id;
      });
      await request(app.getHttpServer())
        .patch(`/api/mechanic/tasks/${photoTaskId}/diagnostics`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ mechanicNotes: 'Scratch on the sill.' })
        .expect(200);
      await request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${photoTaskId}/findings`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ media_ids: [sentId] })
        .expect(201);
    });

    it('lists the predecessor photos for the assigned successor', async () => {
      const list = await asMechanic('get', photos(photoTaskId)).expect(200);
      expect(list.body.data).toEqual([
        expect.objectContaining({ id: sentId, sent: true }),
        expect.objectContaining({ id: unsentId, sent: false }),
      ]);
      const detail = await asMechanic(
        'get',
        `/api/mechanic/tasks/${photoTaskId}`,
      ).expect(200);
      expect(detail.body.mediaIds).toEqual([unsentId]);
    });

    it('rejects non-TECH tokens with 403 on list and remove', async () => {
      const adminToken = createTestAuthToken(
        app.get(AuthService),
        fixtureTenant,
      );
      await request(app.getHttpServer())
        .get(photos(photoTaskId))
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .delete(`${photos(photoTaskId)}/${unsentId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(403);
    });

    it('keeps a sent photo (409) and removes an unsent one', async () => {
      const refused = await asMechanic(
        'delete',
        `${photos(photoTaskId)}/${sentId}`,
      ).expect(409);
      expect(refused.body.code).toBe('MECHANIC_MEDIA_NOT_REMOVABLE');

      await asMechanic('delete', `${photos(photoTaskId)}/${unsentId}`).expect(
        204,
      );
      const list = await asMechanic('get', photos(photoTaskId)).expect(200);
      expect((list.body.data as { id: string }[]).map((row) => row.id)).toEqual(
        [sentId],
      );
    });
  });

  describe('site boundary (AUT-2705, ADR-0022)', () => {
    let otherSiteId: string;
    let otherSiteTaskId: string;
    let otherSiteMembershipId: string;

    beforeAll(async () => {
      await runWithTenantContext(tenantId, async () => {
        const mainSite = await basePrisma.site.findFirstOrThrow({
          where: { id: mainSiteId, tenant_id: tenantId },
          select: { legal_entity_id: true },
        });
        const site = await basePrisma.site.create({
          data: {
            tenant_id: tenantId,
            legal_entity_id: mainSite.legal_entity_id,
            code: `B-${Date.now()}`,
            name: 'Second site',
            timezone: 'Europe/Vienna',
            holiday_country_iso: 'AT',
            is_active: true,
          },
        });
        otherSiteId = site.id;
        const source = await basePrisma.workshopOrder.findFirstOrThrow({
          where: { id: orderId, tenant_id: tenantId },
          select: { customer_id: true, vehicle_id: true },
        });
        const order = await basePrisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            site_id: otherSiteId,
            order_number: `WO-SITE-B-${Date.now()}`,
            customer_id: source.customer_id,
            vehicle_id: source.vehicle_id,
            mechanic_id: mechanicId,
            odometer: 1000,
            fuel_level: 50,
            status: 'INTAKE',
          },
        });
        const task = await basePrisma.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: order.id,
            title: 'Other site task',
            sequence: 1,
            status: 'NOT_STARTED',
          },
        });
        otherSiteTaskId = task.id;
      });
    });

    const get = (id: string) =>
      request(app.getHttpServer())
        .get(`/api/mechanic/tasks/${id}`)
        .set('Authorization', `Bearer ${authToken}`);

    it('answers 404 for a task at a site without membership, the same as for an unknown id, and hides it from the queue', async () => {
      const unknown = await get('00000000-0000-4000-8000-000000000999').expect(
        404,
      );
      const foreign = await get(otherSiteTaskId).expect(404);
      expect(foreign.body.message).toBe(
        String(unknown.body.message).replace(
          '00000000-0000-4000-8000-000000000999',
          otherSiteTaskId,
        ),
      );

      const queue = await request(app.getHttpServer())
        .get('/api/mechanic/queue')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const ids = (queue.body.data as { taskId: string }[]).map(
        (item) => item.taskId,
      );
      expect(ids).not.toContain(otherSiteTaskId);
    });

    it.each([
      ['POST', 'start', {}],
      ['POST', 'pause', { pauseReason: 'WAITING_PARTS' }],
      ['POST', 'complete', {}],
      ['PATCH', 'diagnostics', { mechanicNotes: 'x' }],
      ['POST', 'parts', { description: 'Pad', qty: 1 }],
      ['POST', 'parts-receive-all', {}],
      ['POST', 'findings', {}],
      ['POST', 'media/uploads', { mimeType: 'image/jpeg', sizeBytes: 100 }],
    ])(
      'answers 404 for %s .../%s at a site without membership and changes nothing',
      async (method, path, body) => {
        const agent = request(app.getHttpServer());
        const call =
          method === 'PATCH'
            ? agent.patch(`/api/mechanic/tasks/${otherSiteTaskId}/${path}`)
            : agent.post(`/api/mechanic/tasks/${otherSiteTaskId}/${path}`);
        await call
          .set('Authorization', `Bearer ${authToken}`)
          .send(body)
          .expect(404);
        const task = await prisma.workshopTask.findFirstOrThrow({
          where: { id: otherSiteTaskId, tenant_id: tenantId },
        });
        expect(task.status).toBe('NOT_STARTED');
        expect(task.mechanic_notes).toBeNull();
      },
    );

    it('works at a member site that is not the active site, and stops with 404 once the membership is revoked', async () => {
      await runWithTenantContext(tenantId, async () => {
        const membership = await basePrisma.siteMembership.create({
          data: {
            tenant_id: tenantId,
            user_id: mechanicUserId,
            site_id: otherSiteId,
            is_active: true,
          },
        });
        otherSiteMembershipId = membership.id;
      });

      const detail = await get(otherSiteTaskId).expect(200);
      expect(detail.body.taskId).toBe(otherSiteTaskId);
      const queue = await request(app.getHttpServer())
        .get('/api/mechanic/queue')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(
        (queue.body.data as { taskId: string }[]).map((item) => item.taskId),
      ).toContain(otherSiteTaskId);

      await runWithTenantContext(tenantId, async () => {
        await basePrisma.siteMembership.update({
          where: { id: otherSiteMembershipId },
          data: { is_active: false },
        });
      });
      await get(otherSiteTaskId).expect(404);
    });

    it('receives a staged part at a member site that is not the active site and then completes the task (AUT-2705)', async () => {
      await runWithTenantContext(tenantId, async () => {
        await basePrisma.siteMembership.upsert({
          where: {
            tenant_id_user_id_site_id: {
              tenant_id: tenantId,
              user_id: mechanicUserId,
              site_id: otherSiteId,
            },
          },
          update: { is_active: true },
          create: {
            tenant_id: tenantId,
            user_id: mechanicUserId,
            site_id: otherSiteId,
            is_active: true,
          },
        });
      });
      const { task, line, reservation } = await seedStagedPartLine(
        2,
        otherSiteId,
      );

      const res = await request(app.getHttpServer())
        .post(receivePath(task.id, line.id))
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(res.body.blockedByParts).toBe(false);
      const updated = await prisma.partsReservation.findFirstOrThrow({
        where: { id: reservation.id, tenant_id: tenantId },
      });
      expect(updated.status).toBe('FULFILLED');

      const complete = await request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${task.id}/complete`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(complete.body.taskStatus).toBe('DONE');
    });

    it('names the site and lists the active site first only with a second membership (AUT-3193)', async () => {
      const mainTaskId = await runWithTenantContext(tenantId, async () => {
        const source = await basePrisma.workshopTask.findFirstOrThrow({
          where: { id: otherSiteTaskId, tenant_id: tenantId },
          select: { workshop_order: true },
        });
        const order = await basePrisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            site_id: mainSiteId,
            order_number: `WO-SITE-A-${Date.now()}`,
            customer_id: source.workshop_order.customer_id,
            vehicle_id: source.workshop_order.vehicle_id,
            mechanic_id: mechanicId,
            odometer: 1000,
            fuel_level: 50,
            status: 'INTAKE',
          },
        });
        const task = await basePrisma.workshopTask.create({
          data: {
            tenant_id: tenantId,
            workshop_order_id: order.id,
            title: 'Active site task',
            sequence: 1,
            status: 'NOT_STARTED',
          },
        });
        return task.id;
      });
      const readQueue = async () => {
        const res = await request(app.getHttpServer())
          .get('/api/mechanic/queue')
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);
        return res.body.data as { taskId: string; siteName: string | null }[];
      };
      const setOtherMembership = (isActive: boolean) =>
        runWithTenantContext(tenantId, async () => {
          await basePrisma.siteMembership.update({
            where: { id: otherSiteMembershipId },
            data: { is_active: isActive },
          });
        });

      await setOtherMembership(true);
      const both = await readQueue();
      const ids = both.map((item) => item.taskId);
      expect(ids.indexOf(mainTaskId)).toBeLessThan(
        ids.indexOf(otherSiteTaskId),
      );
      expect(
        both.find((item) => item.taskId === otherSiteTaskId)?.siteName,
      ).toBe('Second site');
      const detail = await get(otherSiteTaskId).expect(200);
      expect(detail.body.siteName).toBe('Second site');

      await setOtherMembership(false);
      const single = await readQueue();
      expect(single.every((item) => item.siteName === null)).toBe(true);
      expect((await get(mainTaskId).expect(200)).body.siteName).toBeNull();
      await setOtherMembership(true);
    });

    it('answers 404 for a task at a member site that is assigned to another technician', async () => {
      await runWithTenantContext(tenantId, async () => {
        await basePrisma.siteMembership.update({
          where: { id: otherSiteMembershipId },
          data: { is_active: true },
        });
        await basePrisma.workshopTask.update({
          where: { id: otherSiteTaskId },
          data: { mechanic_id: null },
        });
        const order = await basePrisma.workshopTask.findFirstOrThrow({
          where: { id: otherSiteTaskId },
          select: { workshop_order_id: true },
        });
        await basePrisma.workshopOrder.update({
          where: { id: order.workshop_order_id },
          data: { mechanic_id: null },
        });
      });
      await get(otherSiteTaskId).expect(404);
    });

    // AUT-3191: a mechanic who works at two sites uses every task action without switching the active site.
    describe('task actions at the second site (AUT-3191)', () => {
      let secondTaskId: string;
      let itemId: string;
      let membershipId: string;
      let sku: string;
      let secondStockId: string;
      let mainStockId: string;

      beforeAll(async () => {
        await runWithTenantContext(tenantId, async () => {
          const membership = await basePrisma.siteMembership.upsert({
            where: {
              tenant_id_user_id_site_id: {
                tenant_id: tenantId,
                user_id: mechanicUserId,
                site_id: otherSiteId,
              },
            },
            update: { is_active: true },
            create: {
              tenant_id: tenantId,
              user_id: mechanicUserId,
              site_id: otherSiteId,
              is_active: true,
            },
          });
          membershipId = membership.id;

          const source = await basePrisma.workshopOrder.findFirstOrThrow({
            where: { id: orderId, tenant_id: tenantId },
            select: { customer_id: true, vehicle_id: true },
          });
          const stamp = `${Date.now()}`;
          const order = await basePrisma.workshopOrder.create({
            data: {
              tenant_id: tenantId,
              site_id: otherSiteId,
              order_number: `WO-3191-${stamp}`,
              customer_id: source.customer_id,
              vehicle_id: source.vehicle_id,
              mechanic_id: mechanicId,
              odometer: 1000,
              fuel_level: 50,
              status: 'IN_PROGRESS',
            },
          });
          const task = await basePrisma.workshopTask.create({
            data: {
              tenant_id: tenantId,
              workshop_order_id: order.id,
              title: 'Second site actions',
              sequence: 1,
              status: 'IN_PROGRESS',
            },
          });
          secondTaskId = task.id;
          const inspection = await basePrisma.workshopInspection.create({
            data: {
              tenant_id: tenantId,
              workshop_order_id: order.id,
              workshop_task_id: task.id,
              title: 'Checklist',
            },
          });
          const item = await basePrisma.workshopInspectionItem.create({
            data: {
              tenant_id: tenantId,
              workshop_inspection_id: inspection.id,
              label_snapshot: 'Brake fluid',
            },
          });
          itemId = item.id;

          sku = `SITE2-${stamp}`;
          const article = await basePrisma.catalogItem.create({
            data: {
              tenant_id: tenantId,
              sku,
              name: 'Second site filter',
              cost_price: 5,
              retail_price: 12,
            },
          });
          // Stock at both sites: only the order's site may be reserved.
          for (const siteId of [otherSiteId, mainSiteId]) {
            const bin = await basePrisma.storageLocation.create({
              data: {
                tenant_id: tenantId,
                site_id: siteId,
                code: `BIN-${stamp}-${siteId.slice(0, 4)}`,
                name: 'Bin',
                type: 'bin',
              },
            });
            const stock = await basePrisma.inventoryStock.create({
              data: {
                tenant_id: tenantId,
                catalog_item_id: article.id,
                site_id: siteId,
                location_id: bin.id,
                quantity_on_hand: siteId === otherSiteId ? 3 : 7,
              },
            });
            if (siteId === otherSiteId) secondStockId = stock.id;
            else mainStockId = stock.id;
          }
        });
      });

      const auth = () => ({ Authorization: `Bearer ${authToken}` });
      const url = (path: string) =>
        `/api/mechanic/tasks/${secondTaskId}/${path}`;
      const reservedOf = async (id: string) => {
        const stock = await prisma.inventoryStock.findFirstOrThrow({
          where: { id, tenant_id: tenantId },
        });
        return Number(stock.quantity_reserved);
      };

      it('reads and saves the checklist while another site is active', async () => {
        const http = app.getHttpServer();
        await request(http).get(url('checklist')).set(auth()).expect(200);
        const saved = await request(http)
          .patch(url('checklist'))
          .set(auth())
          .send({ items: [{ id: itemId, passed: true, notes: 'ok' }] })
          .expect(200);
        expect(saved.body.items[0]).toMatchObject({
          id: itemId,
          passed: true,
          notes: 'ok',
        });
      });

      it('suggests parts from the stock of the order site', async () => {
        const res = await request(app.getHttpServer())
          .get(url(`part-suggestions?q=${sku}`))
          .set(auth())
          .expect(200);
        expect(res.body.data).toEqual([
          expect.objectContaining({ sku, inStock: true }),
        ]);
      });

      it('requests a stock part and reserves it at the order site only', async () => {
        await request(app.getHttpServer())
          .post(url('parts'))
          .set(auth())
          .send({ itemNo: sku, description: 'Filter', qty: 2 })
          .expect(201);
        expect(await reservedOf(secondStockId)).toBe(2);
        expect(await reservedOf(mainStockId)).toBe(0);
      });

      it('answers 404 for checklist, suggestions and part request without an active membership and changes nothing', async () => {
        await runWithTenantContext(tenantId, async () => {
          await basePrisma.siteMembership.update({
            where: { id: membershipId },
            data: { is_active: false },
          });
        });
        const http = app.getHttpServer();
        await request(http).get(url('checklist')).set(auth()).expect(404);
        await request(http)
          .patch(url('checklist'))
          .set(auth())
          .send({ items: [{ id: itemId, passed: false }] })
          .expect(404);
        await request(http)
          .get(url(`part-suggestions?q=${sku}`))
          .set(auth())
          .expect(404);
        await request(http)
          .post(url('parts'))
          .set(auth())
          .send({ itemNo: sku, description: 'Filter', qty: 1 })
          .expect(404);
        const item = await prisma.workshopInspectionItem.findFirstOrThrow({
          where: { id: itemId, tenant_id: tenantId },
        });
        expect(item.passed).toBe(true);
        expect(await reservedOf(secondStockId)).toBe(2);
      });
    });
  });

  // Runs last: it leaves the mechanic clocked out.
  describe('office punch-out stops running labor time (AUT-2316)', () => {
    it('ADMIN CLOCK_OUT closes the open labor entry, pauses the task and clears the queue flag', async () => {
      const adminToken = createTestAuthToken(
        app.get(AuthService),
        fixtureTenant,
      );
      // earlier tests leave punches up to 2s in the future: start from a clean
      // CLOCKED_OUT state strictly after all of them
      const last = await runWithTenantContext(tenantId, () =>
        basePrisma.attendanceEvent.findFirst({
          where: { tenant_id: tenantId, employee_id: mechanicId },
          orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
        }),
      );
      const wait = last ? last.occurred_at.getTime() + 5 - Date.now() : 0;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      await runWithTenantContext(tenantId, () =>
        basePrisma.attendanceEvent.create({
          data: {
            tenant_id: tenantId,
            employee_id: mechanicId,
            type: 'CLOCK_OUT',
            source: 'SELF',
            occurred_at: new Date(),
          },
        }),
      );
      await new Promise((r) => setTimeout(r, 5));
      await request(app.getHttpServer())
        .post('/api/hr/attendance')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ employeeId: mechanicId, type: 'CLOCK_IN' })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${taskCId}/start`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      await request(app.getHttpServer())
        .post('/api/hr/attendance')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ employeeId: mechanicId, type: 'CLOCK_OUT' })
        .expect(201);

      const open = await runWithTenantContext(tenantId, () =>
        basePrisma.laborEntry.count({
          where: {
            tenant_id: tenantId,
            employee_id: mechanicId,
            ended_at: null,
          },
        }),
      );
      expect(open).toBe(0);
      const task = await runWithTenantContext(tenantId, () =>
        basePrisma.workshopTask.findFirstOrThrow({
          where: { id: taskCId, tenant_id: tenantId },
          select: { status: true },
        }),
      );
      expect(task.status).toBe('PAUSED');
      const queue = await request(app.getHttpServer())
        .get('/api/mechanic/queue')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const item = queue.body.data.find(
        (t: { taskId: string }) => t.taskId === taskCId,
      );
      expect(item?.hasOpenLaborEntry).toBe(false);
    });
  });

  describe('last two tasks completed at the same moment (AUT-3188)', () => {
    async function seedOrderWithTwoLastTasks(label: string) {
      return runWithTenantContext(tenantId, async () => {
        const base = await basePrisma.workshopOrder.findFirstOrThrow({
          where: { id: orderId, tenant_id: tenantId },
          select: { customer_id: true, vehicle_id: true },
        });
        const order = await basePrisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            site_id: mainSiteId,
            order_number: `WO-3188-${label}-${Date.now()}`,
            customer_id: base.customer_id,
            vehicle_id: base.vehicle_id,
            mechanic_id: mechanicId,
            odometer: 80000,
            fuel_level: 60,
            status: 'IN_PROGRESS',
          },
        });
        const taskIds: string[] = [];
        for (const sequence of [1, 2]) {
          const task = await basePrisma.workshopTask.create({
            data: {
              tenant_id: tenantId,
              workshop_order_id: order.id,
              title: `Parallel ${sequence}`,
              sequence,
              status: 'IN_PROGRESS',
            },
          });
          taskIds.push(task.id);
        }
        return { orderId: order.id, taskIds };
      });
    }

    const complete = (task: string) =>
      request(app.getHttpServer())
        .post(`/api/mechanic/tasks/${task}/complete`)
        .set('Authorization', `Bearer ${authToken}`);

    const readOrder = (id: string) =>
      prisma.workshopOrder.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
        select: { status: true, tasks: { select: { status: true } } },
      });

    const allDone = {
      status: 'COMPLETED',
      tasks: [{ status: 'DONE' }, { status: 'DONE' }],
    };

    it('two parallel mechanic completions of the last tasks always complete the order', async () => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const seeded = await seedOrderWithTwoLastTasks(`mech-${attempt}`);
        const responses = await Promise.all(seeded.taskIds.map(complete));
        expect(responses.map((res) => res.status)).toEqual([200, 200]);
        expect(await readOrder(seeded.orderId)).toEqual(allDone);
      }
    });

    it('a mechanic and the office completing the last two tasks in parallel complete the order', async () => {
      const adminToken = createTestAuthToken(
        app.get(AuthService),
        fixtureTenant,
      );
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const seeded = await seedOrderWithTwoLastTasks(`office-${attempt}`);
        const [mechanic, office] = await Promise.all([
          complete(seeded.taskIds[0]),
          request(app.getHttpServer())
            .patch(
              `/api/workshop/orders/${seeded.orderId}/tasks/${seeded.taskIds[1]}`,
            )
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'DONE' }),
        ]);
        expect([mechanic.status, office.status]).toEqual([200, 200]);
        expect(await readOrder(seeded.orderId)).toEqual(allDone);
      }
    });

    it('the estimate gate still stops the last of two parallel completions', async () => {
      const seeded = await seedOrderWithTwoLastTasks('estimate');
      await runWithTenantContext(tenantId, () =>
        basePrisma.workshopEstimate.create({
          data: {
            tenant_id: tenantId,
            site_id: mainSiteId,
            workshop_order_id: seeded.orderId,
            estimate_number: `KV-3188-${Date.now()}`,
            year: new Date().getUTCFullYear(),
            versions: {
              create: {
                tenant_id: tenantId,
                version: 1,
                status: 'DRAFT',
              },
            },
          },
        }),
      );

      const responses = await Promise.all(seeded.taskIds.map(complete));

      expect(responses.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(responses.find((res) => res.status === 409)?.body.code).toBe(
        'WORKSHOP_ESTIMATE_NOT_APPROVED',
      );
      const order = await readOrder(seeded.orderId);
      expect(order.status).toBe('IN_PROGRESS');
      expect(order.tasks.map((task) => task.status).sort()).toEqual([
        'DONE',
        'IN_PROGRESS',
      ]);
    });
  });
});
