import { INestApplication } from '@nestjs/common';
import {
  EmployeeRole,
  WorkshopLineItemType,
  WorkshopOrderStatus,
} from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Resources = {
  mechanics: Array<{ id: string; targetHoursOnDay: number | null }>;
};
type Capacity = {
  mechanics: Array<{ id: string; days: Array<{ capacityHours: number }> }>;
};

// The Monday at least one week ahead: capacity and board look at the same future day.
function nextMonday(): string {
  const date = new Date(Date.now() + 7 * 86_400_000);
  date.setUTCDate(date.getUTCDate() + ((8 - date.getUTCDay()) % 7));
  return date.toISOString().slice(0, 10);
}

describe('Plannable employees on board and capacity (AUT-3066, e2e)', () => {
  const monday = nextMonday();
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let otherTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let token: string;
  let orderId: string;
  let mechanicId: string;
  let apprenticeId: string;
  let managerId: string;
  let foreignApprenticeId: string;

  const auth = () => ({ Authorization: `Bearer ${token}` });

  const resources = async () =>
    (
      await request(app.getHttpServer())
        .get(`/api/workshop/resources?date=${monday}`)
        .set(auth())
        .expect(200)
    ).body as Resources;

  const capacity = async () =>
    (
      await request(app.getHttpServer())
        .get(`/api/workshop/capacity?weekStart=${monday}`)
        .set(auth())
        .expect(200)
    ).body as Capacity;

  const assign = (mechanic: string) =>
    request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set(auth())
      .send({ orderId, mechanicId: mechanic });

  const patchEmployee = (id: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch(`/api/employees/${id}`)
      .set(auth())
      .send(body);

  async function employeeWithSchedule(name: string, role: EmployeeRole) {
    const employee = await seedTestEmployee(prisma, {
      tenantId: tenant.tenantId,
      name,
      role,
    });
    await prisma.employeeWorkSchedule.deleteMany({
      where: { tenant_id: tenant.tenantId, employee_id: employee.id },
    });
    await prisma.employeeWorkSchedule.create({
      data: {
        tenant_id: tenant.tenantId,
        employee_id: employee.id,
        // In force long before the viewed Monday.
        effective_from: new Date(Date.parse(monday) - 365 * 86_400_000),
        days: {
          create: Array.from({ length: 7 }, (_, index) => ({
            weekday: index + 1,
            is_working: true,
            start_time: '08:00',
            end_time: '16:30',
            break_minutes: 30,
          })),
        },
      },
    });
    return employee.id;
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'workshop-plannable');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    const siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);

    mechanicId = await employeeWithSchedule('Mechanic', EmployeeRole.MECHANIC);
    apprenticeId = await employeeWithSchedule(
      'Apprentice',
      EmployeeRole.APPRENTICE,
    );
    managerId = await employeeWithSchedule(
      'Manager',
      EmployeeRole.WORKSHOP_MANAGER,
    );

    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2021,
        plate: 'W-PLAN-1',
        vin: `VIN-PLAN-${Date.now()}`,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: 'WO-PLAN-1',
        status: WorkshopOrderStatus.SCHEDULED,
        vehicle_id: vehicle.id,
        odometer: 1000,
        fuel_level: 50,
        scheduled_start_at: new Date(`${monday}T08:00:00.000Z`),
        scheduled_end_at: new Date(`${monday}T09:00:00.000Z`),
        tasks: {
          create: [
            {
              title: 'Tyre change',
              line_items: {
                create: [
                  {
                    type: WorkshopLineItemType.LABOR,
                    item_no: 'LAB-PLAN',
                    description: 'Tyre change',
                    quantity: '1',
                    unit_price: '100.00',
                  },
                ],
              },
            },
          ],
        },
      },
    });
    orderId = order.id;

    otherTenant = await createTestTenant(basePrisma, 'workshop-plannable-other');
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    foreignApprenticeId = (
      await otherPrisma.employee.create({
        data: {
          tenant_id: otherTenant.tenantId,
          name: 'Foreign Apprentice',
          role: EmployeeRole.APPRENTICE,
          plannable: true,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId);
    await teardownTestApp(app);
  });

  it('leaves out non-plannable employees and rejects their assignment with 422', async () => {
    const ids = (await resources()).mechanics.map((row) => row.id);
    expect(ids).toEqual([mechanicId]);
    expect((await capacity()).mechanics.map((row) => row.id)).toEqual([
      mechanicId,
    ]);

    const rejected = await assign(apprenticeId).expect(422);
    expect(rejected.body).toMatchObject({
      code: 'WORKSHOP_BOARD_MECHANIC_WRONG_ROLE',
    });
  });

  it('shows a plannable apprentice on board and capacity with half the hours and assigns the order', async () => {
    const patched = await patchEmployee(apprenticeId, {
      plannable: true,
    }).expect(200);
    expect(patched.body).toMatchObject({ plannable: true });

    const board = await resources();
    const hours = new Map(
      board.mechanics.map((row) => [row.id, row.targetHoursOnDay]),
    );
    expect(hours.get(mechanicId)).toBe(8);
    expect(hours.get(apprenticeId)).toBe(4);
    expect(hours.has(foreignApprenticeId)).toBe(false);

    const week = await capacity();
    const mondayHours = new Map(
      week.mechanics.map((row) => [row.id, row.days[0].capacityHours]),
    );
    expect(mondayHours.get(mechanicId)).toBe(8);
    expect(mondayHours.get(apprenticeId)).toBe(4);
    expect(mondayHours.has(foreignApprenticeId)).toBe(false);

    await assign(apprenticeId).expect(200);
  });

  it('plans a working workshop manager once switched on', async () => {
    await patchEmployee(managerId, { plannable: true }).expect(200);
    expect((await resources()).mechanics.map((row) => row.id)).toContain(
      managerId,
    );
    await assign(managerId).expect(200);
    await assign(apprenticeId).expect(200);
  });

  it('hands the open order to a plannable employee on deactivation and gives it back', async () => {
    await patchEmployee(apprenticeId, {
      isActive: false,
      reassignOpenOrdersTo: managerId,
    }).expect(200);
    const restored = await patchEmployee(apprenticeId, {
      isActive: true,
      restoreOrderIds: [orderId],
      restoreFromMechanicId: managerId,
    }).expect(200);
    expect(restored.body).toMatchObject({ restoredOrderCount: 1 });
  });

  it('follows the role default again after a role change', async () => {
    await patchEmployee(mechanicId, { plannable: false }).expect(200);
    const changed = await patchEmployee(mechanicId, {
      role: EmployeeRole.OTHER,
    }).expect(200);
    expect(changed.body).toMatchObject({ plannable: false });
    const back = await patchEmployee(mechanicId, {
      role: EmployeeRole.MECHANIC,
    }).expect(200);
    expect(back.body).toMatchObject({ plannable: true });
  });
});
