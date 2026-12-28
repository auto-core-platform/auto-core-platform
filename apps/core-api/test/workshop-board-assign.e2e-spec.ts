import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Workshop Board Assign (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  let tenantId: string;
  let customerId: string;
  let vehicleId: string;
  let orderId: string;
  let mechanicId: string;
  let nonMechanicEmployeeId: string;
  let foreignMechanicId: string;
  let siteMechanicId: string;
  let movedAwayMechanicId: string;
  let movedInMechanicId: string;
  let authToken: string;
  let testTenantResult: Awaited<ReturnType<typeof createTestTenant>>;

  beforeAll(async () => {
    app = await createE2eApp();

    const basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);
    const testTenant = await createTestTenant(basePrisma, 'board-assign');
    testTenantResult = testTenant;
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(authService, testTenant);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Board',
        last_name: 'Tester',
        email: `board-assign-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;

    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Audi',
        model: 'A4',
        year: 2020,
        vin: `VIN-BOARD-${Date.now()}`,
        customer_id: customerId,
      },
    });
    vehicleId = vehicle.id;

    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-E2E-${Date.now()}`,
        customer_id: customerId,
        vehicle_id: vehicleId,
        site_id: siteId,
        odometer: 120000,
        fuel_level: 45,
        status: 'INTAKE',
      },
    });
    orderId = order.id;

    const mechanic = await prisma.employee.create({
      data: {
        tenant_id: tenantId,
        name: 'Board Mechanic',
        role: 'MECHANIC',
        is_active: true,
      },
    });
    mechanicId = mechanic.id;

    const nonMechanic = await prisma.employee.create({
      data: {
        tenant_id: tenantId,
        name: 'Board Advisor',
        role: 'SERVICE_ADVISOR',
        is_active: true,
      },
    });
    nonMechanicEmployeeId = nonMechanic.id;

    // AUT-1858: the site link of an employee is the work schedule.
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenantId },
      select: { legal_entity_id: true },
    });
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'GRZ',
        name: 'Graz',
        is_active: true,
      },
    });
    const foreign = await prisma.employee.create({
      data: { tenant_id: tenantId, name: 'Graz Mechanic', role: 'MECHANIC', is_active: true },
    });
    foreignMechanicId = foreign.id;
    await prisma.employeeWorkSchedule.create({
      data: {
        tenant_id: tenantId,
        employee_id: foreign.id,
        site_id: otherSite.id,
        effective_from: new Date(0),
      },
    });
    const local = await prisma.employee.create({
      data: { tenant_id: tenantId, name: 'Main Site Mechanic', role: 'MECHANIC', is_active: true },
    });
    siteMechanicId = local.id;
    await prisma.employeeWorkSchedule.create({
      data: {
        tenant_id: tenantId,
        employee_id: local.id,
        site_id: siteId,
        effective_from: new Date(0),
      },
    });

    // Versioned schedules: only the version in force today counts.
    const makeVersioned = async (name: string, oldSite: string, currentSite: string) => {
      const employee = await prisma.employee.create({
        data: { tenant_id: tenantId, name, role: 'MECHANIC', is_active: true },
      });
      await prisma.employeeWorkSchedule.create({
        data: { tenant_id: tenantId, employee_id: employee.id, site_id: oldSite, effective_from: new Date(0) },
      });
      await prisma.employeeWorkSchedule.create({
        // Same instant for old and new current version would clash; one day after epoch is in the past.
        data: { tenant_id: tenantId, employee_id: employee.id, site_id: currentSite, effective_from: new Date(86_400_000) },
      });
      return employee.id;
    };
    movedAwayMechanicId = await makeVersioned('Moved Away', siteId, otherSite.id);
    movedInMechanicId = await makeVersioned('Moved In', otherSite.id, siteId);
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(app.get<PrismaService>(PrismaService), tenantId);
    }
    await teardownTestApp(app, prisma);
  });

  const assign = (body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  it('assigns a mechanic and returns 200', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        orderId,
        mechanicId,
      })
      .expect(200);

    expect(res.body.id).toBe(orderId);
    expect(res.body.mechanicId).toBe(mechanicId);
  });

  it('unassigns mechanic with mechanicId: null without throwing 500', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        orderId,
        mechanicId: null,
      })
      .expect(200);

    expect(res.body.id).toBe(orderId);
    expect(res.body.mechanicId).toBeNull();
  });

  it('lists only mechanics of the active site (or without a site link)', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/workshop/resources')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const ids = (res.body.mechanics as { id: string }[]).map((m) => m.id);
    expect(ids).toContain(mechanicId);
    expect(ids).toContain(siteMechanicId);
    expect(ids).not.toContain(foreignMechanicId);
  });

  it('uses the current schedule version, not older ones', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/workshop/resources')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const ids = (res.body.mechanics as { id: string }[]).map((m) => m.id);
    expect(ids).toContain(movedInMechanicId);
    expect(ids).not.toContain(movedAwayMechanicId);
  });

  it('rejects a mechanic whose current version moved to another site with 422', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ orderId, mechanicId: movedAwayMechanicId })
      .expect(422);

    expect(res.body.code).toBe('WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE');
  });

  it('accepts a mechanic whose old version was elsewhere but current is here', async () => {
    await request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ orderId, mechanicId: movedInMechanicId })
      .expect(200);
  });

  it('rejects assigning a mechanic of another site with 422 and a code', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ orderId, mechanicId: foreignMechanicId })
      .expect(422);

    expect(res.body.code).toBe('WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE');
  });

  it('rejects assigning a non-mechanic employee with 422', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        orderId,
        mechanicId: nonMechanicEmployeeId,
      })
      .expect(422);

    expect(res.body.code).toBe('WORKSHOP_BOARD_MECHANIC_WRONG_ROLE');
  });

  it('returns the promised pickup on the board, limited to tenant and site (AUT-3739)', async () => {
    const basePrisma = app.get<PrismaService>(PrismaService);
    const promised = new Date(Date.now() - 90 * 60_000);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const otherSite = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, code: 'GRZ' },
    });
    const base = {
      tenant_id: tenantId,
      customer_id: customerId,
      vehicle_id: vehicleId,
      odometer: 1,
      fuel_level: 1,
      pickup_promised_at: promised,
    };
    const done = await prisma.workshopOrder.create({
      data: { ...base, site_id: siteId, order_number: `WO-DONE-${Date.now()}`, status: 'COMPLETED' },
    });
    const elsewhere = await prisma.workshopOrder.create({
      data: { ...base, site_id: otherSite.id, order_number: `WO-GRZ-${Date.now()}`, status: 'INTAKE' },
    });
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { pickup_promised_at: promised },
    });
    const foreignTenant = await createTestTenant(basePrisma, 'board-pickup-other');
    try {
      const res = await request(app.getHttpServer())
        .get('/api/workshop/board/active')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      const open = res.body.data.find((o: { id: string }) => o.id === orderId);
      expect(open.pickupPromisedAt).toBe(promised.toISOString());
      expect(res.body.completed).toEqual([
        expect.objectContaining({ id: done.id, pickupPromisedAt: promised.toISOString() }),
      ]);
      expect(res.body.data.map((o: { id: string }) => o.id)).not.toContain(elsewhere.id);

      const foreign = await request(app.getHttpServer())
        .get('/api/workshop/board/active')
        .set('Authorization', `Bearer ${createTestAuthToken(app.get(AuthService), foreignTenant)}`)
        .expect(200);
      expect(foreign.body).toEqual({ data: [], completed: [] });
    } finally {
      await cleanupTestTenantGraph(basePrisma, foreignTenant.tenantId);
      await prisma.workshopOrder.deleteMany({
        where: { id: { in: [done.id, elsewhere.id] }, tenant_id: tenantId },
      });
      await prisma.workshopOrder.update({
        where: { id: orderId },
        data: { pickup_promised_at: null },
      });
    }
  });

  describe('mechanic double booking (AUT-3754)', () => {
    let early: string;
    let late: string;
    let after: string;
    let elsewhere: string;

    const at = (hour: number) => new Date(Date.UTC(2031, 2, 3, hour));

    const appointment = async (suffix: string, from: number, to: number, siteId: string) => {
      const order = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `WO-${suffix}-${Date.now()}`,
          customer_id: customerId,
          vehicle_id: vehicleId,
          odometer: 1,
          fuel_level: 1,
          status: 'SCHEDULED',
          scheduled_start_at: at(from),
          scheduled_end_at: at(to),
        },
      });
      return order.id;
    };

    const overlapFlags = async () => {
      const res = await request(app.getHttpServer())
        .get('/api/workshop/board/active?date=2031-03-03')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const rows = res.body.data as Array<{ id: string; mechanicOverlap: boolean }>;
      return new Map(rows.map((row) => [row.id, row.mechanicOverlap]));
    };

    beforeAll(async () => {
      const basePrisma = app.get<PrismaService>(PrismaService);
      const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
      const otherSite = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, code: 'GRZ' },
      });
      early = await appointment('EARLY', 8, 14, siteId);
      late = await appointment('LATE', 8, 13, siteId);
      after = await appointment('AFTER', 14, 16, siteId);
      elsewhere = await appointment('GRZ', 8, 16, otherSite.id);
      await prisma.workshopOrder.updateMany({
        where: { id: elsewhere, tenant_id: tenantId },
        data: { mechanic_id: mechanicId },
      });
    });

    afterAll(async () => {
      await prisma.workshopOrder.deleteMany({
        where: { id: { in: [early, late, after, elsewhere] }, tenant_id: tenantId },
      });
    });

    it('assigns both overlapping appointments and names the other one, ignoring other sites', async () => {
      const first = await assign({ orderId: early, mechanicId }).expect(200);
      expect(first.body.mechanicOverlaps).toEqual([]);

      const second = await assign({ orderId: late, mechanicId }).expect(200);
      expect(second.body.mechanicId).toBe(mechanicId);
      expect(second.body.mechanicOverlaps).toEqual([
        {
          orderNumber: expect.stringMatching(/^WO-EARLY-/),
          startAt: at(8).toISOString(),
          endAt: at(14).toISOString(),
        },
      ]);

      const flags = await overlapFlags();
      expect(flags.get(early)).toBe(true);
      expect(flags.get(late)).toBe(true);
    });

    it('reports no overlap for a back-to-back appointment', async () => {
      const res = await assign({ orderId: after, mechanicId }).expect(200);

      expect(res.body.mechanicOverlaps).toEqual([]);
      expect((await overlapFlags()).get(after)).toBe(false);
    });

    it('clears both marks once one order loses the mechanic', async () => {
      const res = await assign({ orderId: late, mechanicId: null }).expect(200);

      expect(res.body.mechanicOverlaps).toEqual([]);
      const flags = await overlapFlags();
      expect(flags.get(early)).toBe(false);
      expect(flags.get(late)).toBe(false);
    });
  });

  it('rejects an unknown order with 404 and a code (AUT-1871)', async () => {
    const res = await request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ orderId: '00000000-0000-4000-8000-000000000000', mechanicId })
      .expect(404);

    expect(res.body.code).toBe('WORKSHOP_BOARD_ORDER_NOT_FOUND');
  });

  it('rejects a completed order with 422 and a code (AUT-1871)', async () => {
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'COMPLETED' },
    });
    try {
      const res = await request(app.getHttpServer())
        .patch('/api/workshop/board/assign')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ orderId, mechanicId })
        .expect(422);

      expect(res.body.code).toBe('WORKSHOP_BOARD_ORDER_NOT_ACTIVE');
    } finally {
      await prisma.workshopOrder.update({
        where: { id: orderId },
        data: { status: 'INTAKE' },
      });
    }
  });

  describe('order with started work', () => {
    let siteId: string;
    let secondMechanicId: string;

    async function createStartedOrder(): Promise<{
      orderId: string;
      taskId: string;
      entryId: string;
    }> {
      const order = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          order_number: `WO-E2E-RUN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          customer_id: customerId,
          vehicle_id: vehicleId,
          site_id: siteId,
          odometer: 120000,
          fuel_level: 45,
          status: 'IN_PROGRESS',
          mechanic_id: mechanicId,
        },
      });
      const task = await prisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title: 'Oil service',
          status: 'IN_PROGRESS',
        },
      });
      // AUT-3189: a mechanic has one open time at most; end the one of an earlier test.
      await prisma.laborEntry.updateMany({
        where: { tenant_id: tenantId, employee_id: mechanicId, ended_at: null },
        data: { ended_at: new Date() },
      });
      const entry = await prisma.laborEntry.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          employee_id: mechanicId,
          started_at: new Date(Date.now() - 60 * 60 * 1000),
        },
      });
      return { orderId: order.id, taskId: task.id, entryId: entry.id };
    }

    async function loadEntryAndTask(started: {
      taskId: string;
      entryId: string;
    }) {
      const [entry, task] = await Promise.all([
        prisma.laborEntry.findFirstOrThrow({
          where: { id: started.entryId, tenant_id: tenantId },
        }),
        prisma.workshopTask.findFirstOrThrow({
          where: { id: started.taskId, tenant_id: tenantId },
        }),
      ]);
      return { entry, task };
    }

    beforeAll(async () => {
      siteId = await resolveTestMainSiteId(
        app.get<PrismaService>(PrismaService),
        tenantId,
      );
      const second = await prisma.employee.create({
        data: {
          tenant_id: tenantId,
          name: 'Second Mechanic',
          role: 'MECHANIC',
          is_active: true,
        },
      });
      secondMechanicId = second.id;
    });

    it('rejects the handover without confirmation and changes nothing', async () => {
      const started = await createStartedOrder();

      const res = await assign({
        orderId: started.orderId,
        mechanicId: secondMechanicId,
      }).expect(409);

      expect(res.body.code).toBe('WORKSHOP_BOARD_HANDOVER_CONFIRMATION_REQUIRED');
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: started.orderId, tenant_id: tenantId },
      });
      const entry = await prisma.laborEntry.findFirstOrThrow({
        where: { id: started.entryId, tenant_id: tenantId },
      });
      expect(order.mechanic_id).toBe(mechanicId);
      expect(entry.ended_at).toBeNull();
    });

    it('ALL hands everything over and ends the open labor time', async () => {
      const started = await createStartedOrder();

      const res = await assign({
        orderId: started.orderId,
        mechanicId: secondMechanicId,
        handover: 'ALL',
      }).expect(200);

      expect(res.body.mechanicId).toBe(secondMechanicId);
      const { entry, task } = await loadEntryAndTask(started);
      expect(entry.ended_at).not.toBeNull();
      expect(task.mechanic_id).toBeNull();
    });

    it('OPEN_TASKS_ONLY keeps the started task and its time with the previous mechanic', async () => {
      const started = await createStartedOrder();

      const res = await assign({
        orderId: started.orderId,
        mechanicId: secondMechanicId,
        handover: 'OPEN_TASKS_ONLY',
      }).expect(200);

      expect(res.body.mechanicId).toBe(secondMechanicId);
      const { entry, task } = await loadEntryAndTask(started);
      expect(entry.ended_at).toBeNull();
      expect(task.mechanic_id).toBe(mechanicId);
    });

    it.each(['TECH'] as const)(
      'rejects a %s token with 403 and changes nothing',
      async (role: 'TECH') => {
        const started = await createStartedOrder();
        const bearer = await createMemberBearer(
          app.get<PrismaService>(PrismaService),
          app.get<AuthService>(AuthService),
          testTenantResult,
          role,
        );

        await request(app.getHttpServer())
          .patch('/api/workshop/board/assign')
          .set('Authorization', bearer)
          .send({
            orderId: started.orderId,
            mechanicId: secondMechanicId,
            handover: 'ALL',
          })
          .expect(403);

        const { entry } = await loadEntryAndTask(started);
        const order = await prisma.workshopOrder.findFirstOrThrow({
          where: { id: started.orderId, tenant_id: tenantId },
        });
        expect(order.mechanic_id).toBe(mechanicId);
        expect(entry.ended_at).toBeNull();
      },
    );

    it.each(['ACCOUNTING'] as const)(
      'rejects a %s token on the board read with 403 (pause notes stay hidden, AUT-1501)',
      async (role) => {
        const bearer = await createMemberBearer(
          app.get<PrismaService>(PrismaService),
          app.get<AuthService>(AuthService),
          testTenantResult,
          role,
        );

        const res = await request(app.getHttpServer())
          .get('/api/workshop/board/active')
          .set('Authorization', bearer)
          .expect(403);

        expect(JSON.stringify(res.body)).not.toContain('pauseNote');
      },
    );

    it('needs no confirmation for a bay change', async () => {
      const started = await createStartedOrder();

      await assign({ orderId: started.orderId, bayId: null }).expect(200);
    });

    it('does not touch started work of another tenant', async () => {
      const basePrisma = app.get<PrismaService>(PrismaService);
      const otherTenant = await createTestTenant(basePrisma, 'board-assign-b');
      try {
        const otherPrisma = createTenantAwarePrisma(
          basePrisma,
          otherTenant.tenantId,
        );
        const otherSite = await resolveTestMainSiteId(
          basePrisma,
          otherTenant.tenantId,
        );
        const otherCustomer = await otherPrisma.customer.create({
          data: {
            tenant_id: otherTenant.tenantId,
            first_name: 'Other',
            last_name: 'Tenant',
            email: `board-assign-b-${Date.now()}@example.com`,
            type: 'PRIVATE',
          },
        });
        const otherVehicle = await otherPrisma.vehicle.create({
          data: {
            tenant_id: otherTenant.tenantId,
            make: 'VW',
            model: 'Golf',
            year: 2021,
            vin: `VIN-BOARD-B-${Date.now()}`,
            customer_id: otherCustomer.id,
          },
        });
        const otherOrder = await otherPrisma.workshopOrder.create({
          data: {
            tenant_id: otherTenant.tenantId,
            order_number: `WO-E2E-B-${Date.now()}`,
            customer_id: otherCustomer.id,
            vehicle_id: otherVehicle.id,
            site_id: otherSite,
            odometer: 1,
            fuel_level: 1,
            status: 'IN_PROGRESS',
          },
        });

        const otherTask = await otherPrisma.workshopTask.create({
          data: {
            tenant_id: otherTenant.tenantId,
            workshop_order_id: otherOrder.id,
            title: 'Foreign task',
            status: 'IN_PROGRESS',
          },
        });
        const otherEmployee = await otherPrisma.employee.create({
          data: {
            tenant_id: otherTenant.tenantId,
            name: 'Foreign Mechanic',
            role: 'MECHANIC',
            is_active: true,
          },
        });
        const otherEntry = await otherPrisma.laborEntry.create({
          data: {
            tenant_id: otherTenant.tenantId,
            workshop_task_id: otherTask.id,
            employee_id: otherEmployee.id,
            started_at: new Date(Date.now() - 60 * 60 * 1000),
          },
        });

        await assign({
          orderId: otherOrder.id,
          mechanicId: secondMechanicId,
          handover: 'ALL',
        }).expect(404);

        const untouched = await otherPrisma.laborEntry.findFirstOrThrow({
          where: { id: otherEntry.id, tenant_id: otherTenant.tenantId },
        });
        expect(untouched.ended_at).toBeNull();
      } finally {
        await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId);
      }
    });
  });

  describe('expected state (AUT-3747)', () => {
    let siteId: string;
    let anna: { id: string; name: string };
    let lukas: { id: string; name: string };
    let counter = 0;

    const createOrder = (
      data: { mechanic_id?: string; bay_id?: string } = {},
    ) =>
      prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          order_number: `WO-E2E-EXP-${Date.now()}-${(counter += 1)}`,
          customer_id: customerId,
          vehicle_id: vehicleId,
          site_id: siteId,
          odometer: 1,
          fuel_level: 1,
          status: 'INTAKE',
          ...data,
        },
      });

    const stored = (id: string) =>
      prisma.workshopOrder.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
      });

    const createMechanic = (name: string) =>
      prisma.employee.create({
        data: { tenant_id: tenantId, name, role: 'MECHANIC', is_active: true },
      });

    beforeAll(async () => {
      siteId = await resolveTestMainSiteId(
        app.get<PrismaService>(PrismaService),
        tenantId,
      );
      anna = await createMechanic('Anna Expected');
      lukas = await createMechanic('Lukas Hofer');
    });

    it('rejects an undo after a later change with 409 and keeps the other assignment', async () => {
      const order = await createOrder();
      await assign({
        orderId: order.id,
        mechanicId: anna.id,
        expectedMechanicId: null,
      }).expect(200);
      await assign({
        orderId: order.id,
        mechanicId: lukas.id,
        expectedMechanicId: anna.id,
      }).expect(200);

      const undo = await assign({
        orderId: order.id,
        mechanicId: null,
        expectedMechanicId: anna.id,
      }).expect(409);

      expect(undo.body).toMatchObject({
        code: 'WORKSHOP_BOARD_ASSIGNMENT_CHANGED',
        orderNumber: order.order_number,
        assignee: 'Lukas Hofer',
      });
      expect((await stored(order.id)).mechanic_id).toBe(lukas.id);
    });

    it('lets only one of two parallel moves of the same order win', async () => {
      const order = await createOrder();

      const results = await Promise.all([
        assign({
          orderId: order.id,
          mechanicId: anna.id,
          expectedMechanicId: null,
        }),
        assign({
          orderId: order.id,
          mechanicId: lukas.id,
          expectedMechanicId: null,
        }),
      ]);

      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
      const winner = results.find((res) => res.status === 200)!;
      const loser = results.find((res) => res.status === 409)!;
      expect(loser.body.code).toBe('WORKSHOP_BOARD_ASSIGNMENT_CHANGED');
      expect((await stored(order.id)).mechanic_id).toBe(winner.body.mechanicId);
    });

    it('answers ASSIGNMENT_REMOVED when the assignment was taken away', async () => {
      const order = await createOrder();

      const res = await assign({
        orderId: order.id,
        mechanicId: lukas.id,
        expectedMechanicId: anna.id,
      }).expect(409);

      expect(res.body.code).toBe('WORKSHOP_BOARD_ASSIGNMENT_REMOVED');
      expect((await stored(order.id)).mechanic_id).toBeNull();
    });

    it('checks the bay the same way and names the current bay', async () => {
      const bay = await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          name: `Expected bay ${Date.now()}`,
        },
      });
      const order = await createOrder({ bay_id: bay.id });

      const res = await assign({
        orderId: order.id,
        bayId: null,
        expectedBayId: null,
      }).expect(409);

      expect(res.body).toMatchObject({
        code: 'WORKSHOP_BOARD_ASSIGNMENT_CHANGED',
        assignee: bay.name,
      });
      expect((await stored(order.id)).bay_id).toBe(bay.id);
    });

    it('stays last-write-wins without an expected state', async () => {
      const order = await createOrder({ mechanic_id: anna.id });

      await assign({ orderId: order.id, mechanicId: lukas.id }).expect(200);

      expect((await stored(order.id)).mechanic_id).toBe(lukas.id);
    });
  });

  describe('bay conflicts (AUT-2511)', () => {
    let siteId: string;
    const day = new Date();
    day.setUTCDate(day.getUTCDate() + 3);
    // Default opening hours end Saturday at 12:00 and close Sunday, so these windows need a Monday to Friday.
    while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() + 1);
    day.setUTCHours(0, 0, 0, 0);
    const at = (hour: number, minute = 0) =>
      new Date(day.getTime() + (hour * 60 + minute) * 60_000);
    let counter = 0;

    const createBay = (name: string) =>
      prisma.bay.create({
        data: { tenant_id: tenantId, site_id: siteId, name: `${name}-${Date.now()}-${(counter += 1)}` },
      });

    const createOrder = (bayId: string | null, start: Date, end: Date) =>
      prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          order_number: `WO-E2E-BAY-${Date.now()}-${(counter += 1)}`,
          customer_id: customerId,
          vehicle_id: vehicleId,
          site_id: siteId,
          odometer: 1,
          fuel_level: 1,
          status: 'SCHEDULED',
          bay_id: bayId,
          scheduled_start_at: start,
          scheduled_end_at: end,
        },
      });

    const bayOf = async (id: string) =>
      (await prisma.workshopOrder.findFirstOrThrow({ where: { id, tenant_id: tenantId } })).bay_id;

    beforeAll(async () => {
      siteId = await resolveTestMainSiteId(app.get<PrismaService>(PrismaService), tenantId);
    });

    it('rejects an overlapping order with 409 WORKSHOP_BAY_OCCUPIED, saves nothing and answers like PATCH /workshop/orders/:id', async () => {
      const [taken, own] = await Promise.all([createBay('taken'), createBay('own')]);
      const blocker = await createOrder(taken.id, at(8), at(10));
      const moving = await createOrder(own.id, at(8, 30), at(9, 30));

      const board = await assign({ orderId: moving.id, bayId: taken.id }).expect(409);
      const update = await request(app.getHttpServer())
        .patch(`/api/workshop/orders/${moving.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ bayId: taken.id })
        .expect(409);

      expect(board.body.code).toBe('WORKSHOP_BAY_OCCUPIED');
      expect(board.body.orderNumber).toBe(blocker.order_number);
      expect(board.body.code).toBe(update.body.code);
      expect(board.body.orderNumber).toBe(update.body.orderNumber);
      expect(board.body.startAt).toBe(update.body.startAt);
      expect(await bayOf(moving.id)).toBe(own.id);
    });

    it('rejects a bay held by a verified online request with 409 and saves nothing', async () => {
      const [held, own] = await Promise.all([createBay('held'), createBay('own')]);
      const type = await prisma.workshopAppointmentType.create({
        data: {
          tenant_id: tenantId,
          name: `Hold type ${Date.now()}-${(counter += 1)}`,
          default_duration_minutes: 60,
        },
      });
      await prisma.workshopBookingRequest.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          status: 'HELD',
          appointment_type_id: type.id,
          customer_name: 'Klaus Kombi',
          email: 'klaus@example.com',
          email_normalized: 'klaus@example.com',
          plate: 'W-QA24',
          plate_normalized: 'WQA24',
          bay_id: held.id,
          scheduled_start_at: at(11),
          scheduled_end_at: at(12),
          hold_expires_at: new Date(Date.now() + 60 * 60_000),
          pending_expires_at: new Date(Date.now() + 60 * 60_000),
        },
      });
      const moving = await createOrder(own.id, at(11, 30), at(12, 30));

      const res = await assign({ orderId: moving.id, bayId: held.id }).expect(409);

      expect(res.body.code).toMatch(/^WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST/);
      expect(await bayOf(moving.id)).toBe(own.id);
    });

    it('assigns a free bay with 200 as before, also next to a non-overlapping order', async () => {
      const [target, own] = await Promise.all([createBay('target'), createBay('own')]);
      await createOrder(target.id, at(8), at(9));
      const moving = await createOrder(own.id, at(9), at(10));

      const res = await assign({ orderId: moving.id, bayId: target.id }).expect(200);

      expect(res.body.bayId).toBe(target.id);
    });

    it('does not check the bay again when the order already sits on it', async () => {
      const bay = await createBay('same');
      const order = await createOrder(bay.id, at(8), at(9));

      await assign({ orderId: order.id, bayId: bay.id }).expect(200);
    });

    describe('order without its own appointment (AUT-3749)', () => {
      // Only Date is faked: a weekday at 07:00 UTC (08:00/09:00 Vienna), the other appointment 12:00-14:00 UTC.
      let bearer: string;
      beforeAll(() => {
        jest.useFakeTimers({
          now: at(7),
          doNotFake: [
            'nextTick',
            'setImmediate',
            'clearImmediate',
            'setTimeout',
            'clearTimeout',
            'setInterval',
            'clearInterval',
            'queueMicrotask',
            'hrtime',
            'performance',
          ],
        });
        bearer = createTestAuthToken(app.get(AuthService), testTenantResult);
      });
      afterAll(() => {
        jest.useRealTimers();
      });

      const scenario = async (laborHours: number | null, onTheBay?: 'no-slot' | 'early' | 'intake-tomorrow') => {
        const bay = await createBay('window');
        const blocker = await createOrder(bay.id, at(12), at(14));
        if (onTheBay === 'intake-tomorrow') {
          await prisma.workshopOrder.update({
            where: { id: blocker.id, tenant_id: tenantId },
            data: { status: 'INTAKE', scheduled_start_at: at(36), scheduled_end_at: at(38) },
          });
        } else if (onTheBay) {
          await prisma.workshopOrder.update({
            where: { id: blocker.id, tenant_id: tenantId },
            data: {
              status: 'IN_PROGRESS',
              ...(onTheBay === 'no-slot' && { scheduled_start_at: null, scheduled_end_at: null }),
            },
          });
        }
        const moving = await createOrder(null, at(7), at(8));
        await prisma.workshopOrder.update({
          where: { id: moving.id, tenant_id: tenantId },
          data: {
            status: 'IN_PROGRESS',
            scheduled_start_at: null,
            scheduled_end_at: null,
          },
        });
        if (laborHours !== null) {
          const task = await prisma.workshopTask.create({
            data: {
              tenant_id: tenantId,
              workshop_order_id: moving.id,
              title: 'Service',
            },
          });
          await prisma.workshopTaskLineItem.create({
            data: {
              tenant_id: tenantId,
              workshop_task_id: task.id,
              type: 'LABOR',
              item_no: 'AW-1',
              description: 'Service',
              quantity: laborHours,
              unit_price: 100,
            },
          });
        }
        const response = await request(app.getHttpServer())
          .patch('/api/workshop/board/assign')
          .set('Authorization', `Bearer ${bearer}`)
          .send({ orderId: moving.id, bayId: bay.id });
        return { response, bay, moving };
      };

      it.each([
        ['with 1 h of planned labor', 1],
        ['without planned labor time', null],
      ])(
        'assigns an order %s and names the next appointment',
        async (_label, hours) => {
          const { response, bay, moving } = await scenario(hours);

          expect(response.status).toBe(200);
          expect(response.body.bayNextBookedAt).toBe(at(12).toISOString());
          expect(await bayOf(moving.id)).toBe(bay.id);
        },
      );

      it('rejects a bay whose car started work before its later appointment', async () => {
        const { response, moving } = await scenario(1, 'early');

        expect(response.status).toBe(409);
        expect(response.body).toMatchObject({
          code: 'WORKSHOP_BAY_OCCUPIED',
          startAt: at(7).toISOString(),
          endAt: at(14).toISOString(),
        });
        expect(await bayOf(moving.id)).toBeNull();
      });

      it('assigns a bay whose intake order was moved to the next day', async () => {
        const { response, bay, moving } = await scenario(1, 'intake-tomorrow');

        expect(response.status).toBe(200);
        expect(response.body.bayNextBookedAt).toBeNull();
        expect(await bayOf(moving.id)).toBe(bay.id);
      });

      it('rejects 6 h of planned labor with the time of the other appointment', async () => {
        const { response, moving } = await scenario(6);

        expect(response.status).toBe(409);
        expect(response.body).toMatchObject({
          code: 'WORKSHOP_BAY_OCCUPIED',
          startAt: at(12).toISOString(),
          endAt: at(14).toISOString(),
        });
        expect(await bayOf(moving.id)).toBeNull();
      });

      it('rejects a bay a running order is standing on', async () => {
        const { response, moving } = await scenario(1, 'no-slot');

        expect(response.status).toBe(409);
        expect(response.body.code).toBe('WORKSHOP_BAY_OCCUPIED');
        expect(await bayOf(moving.id)).toBeNull();
      });
    });

    describe('running order without a bay (AUT-2521)', () => {
      const createRunning = async (bayId: string | null) => {
        const order = await createOrder(bayId, at(16), at(17));
        await prisma.workshopOrder.update({
          where: { id: order.id },
          data: { status: 'IN_PROGRESS' },
        });
        return order;
      };
      const patchOrder = (id: string, body: Record<string, unknown>) =>
        request(app.getHttpServer())
          .patch(`/api/workshop/orders/${id}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send(body);

      it('sets a bay and keeps the window', async () => {
        const bay = await createBay('running');
        const order = await createRunning(null);

        const res = await patchOrder(order.id, { bayId: bay.id }).expect(200);

        expect(res.body.bayId ?? res.body.bay_id).toBe(bay.id);
      });

      it('sets bay and window on a running order that has no slot', async () => {
        const bay = await createBay('running');
        const order = await createRunning(null);
        await prisma.workshopOrder.update({
          where: { id: order.id },
          data: { scheduled_start_at: null, scheduled_end_at: null },
        });

        const res = await patchOrder(order.id, {
          bayId: bay.id,
          scheduledStartAt: at(18).toISOString(),
          scheduledEndAt: at(19).toISOString(),
        }).expect(200);

        expect(res.body.bayId ?? res.body.bay_id).toBe(bay.id);
      });

      it('answers a changed start with 400 WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED', async () => {
        const bay = await createBay('running');
        const order = await createRunning(null);

        const res = await patchOrder(order.id, {
          bayId: bay.id,
          scheduledStartAt: at(15).toISOString(),
        }).expect(400);

        expect(res.body.code).toBe('WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED');
      });

      it('answers another bay for a running order that has one with the same code', async () => {
        const [current, other] = await Promise.all([createBay('current'), createBay('other')]);
        const order = await createRunning(current.id);

        const res = await patchOrder(order.id, { bayId: other.id }).expect(400);

        expect(res.body.code).toBe('WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED');
      });
    });

    it('lets only one of two parallel assignments with overlapping windows take the bay', async () => {
      const [target, bayA, bayB] = await Promise.all([createBay('target'), createBay('a'), createBay('b')]);
      const first = await createOrder(bayA.id, at(14), at(15));
      const second = await createOrder(bayB.id, at(14, 30), at(15, 30));

      const results = await Promise.all([
        assign({ orderId: first.id, bayId: target.id }),
        assign({ orderId: second.id, bayId: target.id }),
      ]);

      expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    });
  });
});
