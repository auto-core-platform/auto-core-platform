import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createIdentityInputFingerprint } from '../src/vehicle/vehicle-identity.util.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/**
 * AUT-3942: a task sold with 4 h and assigned to Lukas, on which Florian clocks 3 h and Lukas 1 h, is invoiced as
 * 3 h Florian and 1 h Lukas; a corrected entry splits again. Dates derive from the real clock.
 */
describe('Fakturierte Stunden nach gestempelter Zeit (AUT-3942, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;
  let ownerToken: string;
  let florianId: string;
  let lukasId: string;
  let florianEntryId: string;

  const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const at = (time: string) => new Date(`${day}T${time}Z`);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const tenant = await createTestTenant(prisma, 'aut3942-split');
    tenantId = tenant.tenantId;
    // Per-person figures are part of what this spec checks (AUT-3975).
    await prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { person_report_enabled_at: new Date() },
    });
    ownerToken = createTestAuthToken(app.get(AuthService), tenant);

    await runWithTenantContext(tenantId, async () => {
      const site = await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId, code: 'MAIN' },
        select: { id: true },
      });
      siteId = site.id;
      const mechanic = (name: string) =>
        seedTestEmployee(prisma, { tenantId, name, role: 'MECHANIC' });
      florianId = (await mechanic('Florian')).id;
      lukasId = (await mechanic('Lukas')).id;
      const vin = `VF1AUT3942${Date.now()}`;
      const plate = `SPL-${Date.now()}`;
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
          first_name: 'Split',
          last_name: 'Kunde',
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          email: `aut3942-${Date.now()}@example.com`,
        },
      });
      const order = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
          order_number: `WO-3942-${Date.now()}`,
          status: 'INTAKE',
          odometer: 0,
          fuel_level: 50,
          mechanic_id: lukasId,
        },
      });
      const task = await prisma.workshopTask.create({
        data: {
          tenant_id: tenantId,
          workshop_order_id: order.id,
          title: 'Zu zweit',
          mechanic_id: lukasId,
        },
      });
      const line = await prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'LABOR',
          item_no: 'AW-1',
          description: 'Arbeit',
          quantity: 4,
          unit_price: 100,
        },
      });
      const clock = (employeeId: string, from: string, to: string) =>
        prisma.laborEntry.create({
          data: {
            tenant_id: tenantId,
            workshop_task_id: task.id,
            employee_id: employeeId,
            started_at: at(from),
            ended_at: at(to),
          },
        });
      florianEntryId = (await clock(florianId, '07:00:00', '10:00:00')).id;
      await clock(lukasId, '10:00:00', '11:00:00');
      await prisma.invoice.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          customer_id: customer.id,
          workshop_order_id: order.id,
          status: 'FINALIZED',
          date: at('12:00:00'),
          due_date: at('12:00:00'),
          total_net: 400,
          total_tax: 80,
          total_gross: 480,
          items: {
            create: {
              tenant_id: tenantId,
              workshop_task_line_item_id: line.id,
              description: 'Arbeit',
              quantity: 4,
              unit_price: 100,
              tax_rate: 20,
              line_total: 400,
            },
          },
        },
      });
    });
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(prisma, tenantId);
    await teardownTestApp(app);
  });

  async function mechanicRows() {
    const { body } = await request(app.getHttpServer())
      .get('/api/reports/workshop-kpis/mechanics')
      .query({ siteId, from: day, to: day, groupBy: 'mechanic' })
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    return Object.fromEntries(
      (body.data as Array<Record<string, string>>).map((row) => [
        row.mechanic_id,
        [row.sold_hours, row.labor_net_revenue, row.productivity_percent],
      ]),
    );
  }

  const setFlorianEnd = (time: string) =>
    runWithTenantContext(tenantId, () =>
      prisma.laborEntry.update({
        where: { id: florianEntryId, tenant_id: tenantId },
        data: { ended_at: at(time) },
      }),
    );

  it('splits the invoiced hours and revenue by clocked time', async () => {
    expect(await mechanicRows()).toEqual({
      [florianId]: ['3.00', '300.00', '100.00'],
      [lukasId]: ['1.00', '100.00', '100.00'],
    });
  });

  it('splits again after a clocked entry is corrected', async () => {
    await setFlorianEnd('08:00:00');

    expect(await mechanicRows()).toEqual({
      [florianId]: ['2.00', '200.00', '200.00'],
      [lukasId]: ['2.00', '200.00', '200.00'],
    });
  });

  it('gives everything to the assigned mechanic without clocked time', async () => {
    await runWithTenantContext(tenantId, () =>
      prisma.laborEntry.deleteMany({ where: { tenant_id: tenantId } }),
    );

    expect(await mechanicRows()).toEqual({
      [lukasId]: ['4.00', '400.00', null],
    });
  });
});
