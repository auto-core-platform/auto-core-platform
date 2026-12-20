import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createIdentityInputFingerprint } from '../src/vehicle/vehicle-identity.util.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/**
 * AUT-3001: a forgotten clock-out (automatic close at 23:59) is corrected to 16:00. The task time that the close also
 * ended follows, so the order shows 8 h and the KPI counts 8 clocked hours. Dates derive from the real clock.
 */
describe('Auftragszeit nach korrigiertem automatischem Gehen (AUT-3001, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;
  let ownerToken: string;
  let tenantFixture: Awaited<ReturnType<typeof createTestTenant>>;
  let employeeId: string;
  let orderId: string;
  let taskId: string;
  let autoCloseEventId: string;

  const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const at = (time: string) => new Date(`${day}T${time}Z`);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(prisma, 'aut3001-labor');
    tenantId = tenant.tenantId;
    tenantFixture = tenant;
    ownerToken = createTestAuthToken(auth, tenant);

    await runWithTenantContext(tenantId, async () => {
      const site = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, code: 'MAIN' },
        select: { id: true },
      });
      siteId = site.id;
      const owner = await prisma.user.findFirstOrThrow({
        where: { firebaseUid: tenant.firebaseUid },
        select: { id: true },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: owner.id,
          site_id: siteId,
          is_active: true,
        },
      });

      const employee = await seedTestEmployee(prisma, {
        tenantId,
        name: 'Labor Mechaniker',
        role: 'MECHANIC',
      });
      employeeId = employee.id;
      const vin = `VF1AUT3001${Date.now()}`;
      const plate = `AUT-${Date.now()}`;
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          vin,
          plate,
          make: 'Peugeot',
          model: '308',
          year: 2020,
          identity_keys: { vin },
          identity_input_fingerprint: createIdentityInputFingerprint(
            vin,
            plate,
          ),
          identity_resolved_at: new Date(),
        },
      });
      const customer = await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Labor',
          last_name: 'Kunde',
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          email: `aut3001-${Date.now()}@example.com`,
        },
      });
      const order = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
          order_number: `WO-3001-${Date.now()}`,
          status: 'INTAKE',
          odometer: 0,
          fuel_level: 50,
        },
      });
      orderId = order.id;
      const task = await prisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: orderId,
          title: 'Vergessenes Ausstempeln',
        },
      });
      taskId = task.id;
      await prisma.attendanceEvent.create({
        data: {
          tenant_id: tenantId,
          employee_id: employeeId,
          type: 'CLOCK_IN',
          source: 'SELF',
          occurred_at: at('06:00:00'),
        },
      });
      const auto = await prisma.attendanceEvent.create({
        data: {
          tenant_id: tenantId,
          employee_id: employeeId,
          type: 'CLOCK_OUT',
          source: 'AUTO_SHIFT_CLOSE',
          occurred_at: at('21:59:00'),
        },
      });
      autoCloseEventId = auto.id;
      await prisma.laborEntry.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: taskId,
          employee_id: employeeId,
          started_at: at('06:00:00'),
          ended_at: at('21:59:20'),
          pause_reason: 'AUTO_SHIFT_CLOSE',
        },
      });
    });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  const trackedHours = async () => {
    const { body } = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    return body.tasks.find((t: { id: string }) => t.id === taskId)
      .trackedHours as number;
  };

  const kpiClockedHours = async () => {
    const { body } = await request(app.getHttpServer())
      .get('/api/reports/workshop-kpis')
      .query({
        siteId,
        from: new Date(Date.now() - 4 * 86_400_000).toISOString().slice(0, 10),
        to: new Date().toISOString().slice(0, 10),
        groupBy: 'mechanic',
      })
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    return body.totals.clocked_hours as string;
  };

  it('shows the forgotten time first, then 8 h on the order and in the KPI after the correction', async () => {
    expect(await trackedHours()).toBe(15.99);
    expect(await kpiClockedHours()).toBe('15.99');

    await request(app.getHttpServer())
      .post(`/api/hr/attendance/${autoCloseEventId}/correct`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        occurredAt: at('14:00:00').toISOString(),
        reason: 'Gegangen um 16:00',
      })
      .expect(201);

    expect(await trackedHours()).toBe(8);
    expect(await kpiClockedHours()).toBe('8.00');
  });

  it('corrects task time with a reason and keeps old and new value in the log', async () => {
    const entry = await runWithTenantContext(tenantId, () =>
      prisma.laborEntry.findFirstOrThrow({
        where: { tenant_id: tenantId, workshop_task_id: taskId },
      }),
    );
    await request(app.getHttpServer())
      .patch(
        `/api/workshop/orders/${orderId}/tasks/${taskId}/labor-entries/${entry.id}`,
      )
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ endedAt: at('12:00:00').toISOString(), reason: ' ' })
      .expect(400);
    await request(app.getHttpServer())
      .patch(
        `/api/workshop/orders/${orderId}/tasks/${taskId}/labor-entries/${entry.id}`,
      )
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        endedAt: at('12:00:00').toISOString(),
        reason: 'Mittagspause nicht gestempelt',
      })
      .expect(200);

    expect(await trackedHours()).toBe(6);
    const logs = await runWithTenantContext(tenantId, () =>
      prisma.auditLog.findMany({
        where: {
          tenant_id: tenantId,
          entity_type: 'LaborEntryCorrection',
          entity_id: entry.id,
        },
        orderBy: { occurred_at: 'asc' },
      }),
    );
    expect(logs.map((log) => log.source)).toEqual([
      'LABOR_ENTRY_AUTO_SHORTEN',
      'LABOR_ENTRY_CORRECT',
    ]);
    expect(logs[1].after).toMatchObject({
      correction_reason: 'Mittagspause nicht gestempelt',
    });
    expect(logs[1].before).toMatchObject({
      ended_at: at('14:00:00').toISOString(),
    });
  });

  it.each(['SALES', 'TECH'] as const)(
    'denies %s the list and the correction of task time with 403',
    async (role) => {
      const bearer = await createMemberBearer(
        prisma,
        app.get(AuthService),
        tenantFixture,
        role,
      );
      const entry = await runWithTenantContext(tenantId, () =>
        prisma.laborEntry.findFirstOrThrow({
          where: { tenant_id: tenantId, workshop_task_id: taskId },
        }),
      );
      const base = `/api/workshop/orders/${orderId}/tasks/${taskId}/labor-entries`;
      await request(app.getHttpServer())
        .get(base)
        .set('Authorization', bearer)
        .expect(403);
      await request(app.getHttpServer())
        .patch(`${base}/${entry.id}`)
        .set('Authorization', bearer)
        .send({ endedAt: at('12:00:00').toISOString(), reason: 'x' })
        .expect(403);
    },
  );

  it('answers 404 for a task of another order and for an unknown entry', async () => {
    const base = `/api/workshop/orders/${orderId}/tasks`;
    await request(app.getHttpServer())
      .get(`${base}/00000000-0000-4000-8000-000000000000/labor-entries`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(
        `${base}/${taskId}/labor-entries/00000000-0000-4000-8000-000000000000`,
      )
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ endedAt: at('12:00:00').toISOString(), reason: 'x' })
      .expect(404);
  });

  it('lists time outside the attendance as needing a check', async () => {
    const { body } = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}/tasks/${taskId}/labor-entries`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ employeeName: 'Labor Mechaniker' });
    expect(typeof body[0].needsReview).toBe('boolean');
  });
});
