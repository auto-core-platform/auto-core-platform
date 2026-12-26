import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Employee deactivation handover by site (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let mainSiteId: string;
  let otherSiteId: string;
  let leaverId: string;
  let mainMechanicId: string;
  let otherMechanicId: string;
  let mainOrderId: string;
  let otherOrderId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    const basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma, 'emp-handover');
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
    mainSiteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const mainSite = await prisma.site.findFirstOrThrow({
      where: { id: mainSiteId, tenant_id: tenantId },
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
    otherSiteId = otherSite.id;

    const mechanic = async (name: string, siteId: string) => {
      const employee = await prisma.employee.create({
        data: { tenant_id: tenantId, name, role: 'MECHANIC' },
      });
      await prisma.employeeWorkSchedule.create({
        data: {
          tenant_id: tenantId,
          employee_id: employee.id,
          site_id: siteId,
          effective_from: new Date(0),
        },
      });
      return employee.id;
    };
    mainMechanicId = await mechanic('Main Mechanic', mainSiteId);
    otherMechanicId = await mechanic('Graz Mechanic', otherSiteId);
    leaverId = (
      await prisma.employee.create({
        data: { tenant_id: tenantId, name: 'Leaver', role: 'MECHANIC' },
      })
    ).id;

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Handover',
        last_name: 'Tester',
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Audi',
        model: 'A4',
        year: 2020,
        vin: `VIN-HANDOVER-${Date.now()}`,
        customer_id: customer.id,
      },
    });
    const order = async (suffix: string, siteId: string) =>
      (
        await prisma.workshopOrder.create({
          data: {
            tenant_id: tenantId,
            order_number: `WO-HANDOVER-${suffix}-${Date.now()}`,
            customer_id: customer.id,
            vehicle_id: vehicle.id,
            site_id: siteId,
            mechanic_id: leaverId,
            odometer: 1000,
            fuel_level: 50,
            status: 'SCHEDULED',
          },
        })
      ).id;
    mainOrderId = await order('MAIN', mainSiteId);
    otherOrderId = await order('GRZ', otherSiteId);
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(app.get(PrismaService), tenantId);
    }
    await teardownTestApp(app, prisma);
  });

  const patch = (body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch(`/api/employees/${leaverId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  const mechanicOfOrders = async () =>
    Promise.all(
      [mainOrderId, otherOrderId].map(async (id) => {
        const order = await prisma.workshopOrder.findFirstOrThrow({
          where: { id, tenant_id: tenantId },
        });
        return order.mechanic_id;
      }),
    );

  it('offers per site only the mechanics who work there', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/employees/${leaverId}/open-orders`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const sites = res.body.sites as { siteId: string; mechanicIds: string[] }[];
    const at = (siteId: string) =>
      sites.find((site) => site.siteId === siteId)?.mechanicIds;
    expect(at(mainSiteId)).toContain(mainMechanicId);
    expect(at(mainSiteId)).not.toContain(otherMechanicId);
    expect(at(otherSiteId)).toContain(otherMechanicId);
    expect(at(otherSiteId)).not.toContain(mainMechanicId);
  });

  it('rejects a mechanic of another site with 422 and changes nothing', async () => {
    const res = await patch({
      isActive: false,
      reassignOpenOrdersTo: otherMechanicId,
    }).expect(422);

    expect(res.body.code).toBe('EMPLOYEE_HANDOVER_MECHANIC_NOT_AT_SITE');
    expect(await mechanicOfOrders()).toEqual([leaverId, leaverId]);
    const leaver = await prisma.employee.findFirstOrThrow({
      where: { id: leaverId, tenant_id: tenantId },
    });
    expect(leaver.is_active).toBe(true);
  });

  it('hands over per site and gives the orders back on undo', async () => {
    const bySite = [
      { siteId: mainSiteId, mechanicId: mainMechanicId },
      { siteId: otherSiteId, mechanicId: otherMechanicId },
    ];

    const res = await patch({
      isActive: false,
      reassignOpenOrdersBySite: bySite,
    }).expect(200);

    expect(await mechanicOfOrders()).toEqual([mainMechanicId, otherMechanicId]);

    const undo = await patch({
      isActive: true,
      restoreOrderIds: res.body.reassignedOrderIds as string[],
      restoreFromBySite: bySite,
    }).expect(200);

    expect(undo.body.restoredOrderCount).toBe(2);
    expect(await mechanicOfOrders()).toEqual([leaverId, leaverId]);
  });
});
