import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Bill-to customer (AUT-638, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let auth: AuthService;
  let tenantId: string;
  let siteId: string;
  let foreignTenantId: string;
  let adminToken: string;
  let salesToken: string;
  let techToken: string;
  let foreignAdminToken: string;

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${adminToken}`);

  async function createCustomer(name: string, extra: Record<string, unknown> = {}) {
    const res = await asAdmin(api().post('/api/customers'))
      .send({
        first_name: name,
        last_name: 'Fixture',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        ...extra,
      })
      .expect(201);
    return res.body.id as string;
  }

  async function createVehicle(customerId: string) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `VIN-${randomUUID()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customerId,
      },
    });
    return vehicle.id;
  }

  async function createOrder(customerId: string, extra: Record<string, unknown> = {}) {
    const vehicleId = await createVehicle(customerId);
    return asAdmin(api().post('/api/workshop/orders')).send({
      customerId,
      vehicleId,
      odometer: 1000,
      fuelLevel: 50,
      ...extra,
    });
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    auth = app.get(AuthService);

    const tenant = await createTestTenant(basePrisma, 'aut-638');
    tenantId = tenant.tenantId;
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const foreign = await createTestTenant(basePrisma, 'aut-638-foreign');
    foreignTenantId = foreign.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);

    adminToken = auth.createTestToken({
      sub: tenant.firebaseUid,
      email: tenant.email,
      tenantId,
      role: 'ADMIN',
    });
    foreignAdminToken = auth.createTestToken({
      sub: foreign.firebaseUid,
      email: foreign.email,
      tenantId: foreignTenantId,
      role: 'ADMIN',
    });

    const seedRole = async (role: TenantMemberRole) => {
      const uid = `bill-to-${role.toLowerCase()}-${tenantId}`;
      const email = `${role.toLowerCase()}-${tenantId}@test.local`;
      const user = await prisma.user.create({
        data: {
          firebaseUid: uid,
          email,
          active_tenant_id: tenantId,
          active_site_id: siteId,
        },
      });
      await seedTestTenantMember(basePrisma, { tenantId, userId: user.id, role });
      await prisma.siteMembership.create({
        data: { tenant_id: tenantId, user_id: user.id, site_id: siteId, is_active: true },
      });
      return auth.createTestToken({ sub: uid, email, tenantId, role });
    };
    salesToken = await seedRole('SALES');
    techToken = await seedRole('TECH');
  });

  afterAll(async () => {
    if (basePrisma && tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    if (basePrisma && foreignTenantId) {
      await cleanupTestTenantGraph(basePrisma, foreignTenantId);
    }
    if (app) await teardownTestApp(app);
  });

  describe('customer default bill-to', () => {
    it('persists a valid default bill-to and audits the change', async () => {
      const customerId = await createCustomer('Persist');
      const payerId = await createCustomer('Payer');

      const res = await asAdmin(api().patch(`/api/customers/${customerId}`))
        .send({ default_bill_to_customer_id: payerId })
        .expect(200);

      expect(res.body.default_bill_to_customer_id).toBe(payerId);
      const audit = await prisma.auditLog.findMany({
        where: { tenant_id: tenantId, entity_type: 'Customer', entity_id: customerId },
      });
      expect(JSON.stringify(audit.map((row) => row.after))).toContain(payerId);
    });

    it('rejects the customer itself and a chain', async () => {
      const customerId = await createCustomer('Self');
      const payerId = await createCustomer('Chain Payer');
      const outerId = await createCustomer('Outer');
      await asAdmin(api().patch(`/api/customers/${payerId}`))
        .send({ default_bill_to_customer_id: outerId })
        .expect(200);

      const self = await asAdmin(api().patch(`/api/customers/${customerId}`))
        .send({ default_bill_to_customer_id: customerId })
        .expect(400);
      expect(self.body.code).toBe('CUSTOMER_BILL_TO_SELF');

      const chain = await asAdmin(api().patch(`/api/customers/${customerId}`))
        .send({ default_bill_to_customer_id: payerId })
        .expect(400);
      expect(chain.body.code).toBe('CUSTOMER_BILL_TO_CHAIN');
    });

    it('never accepts a bill-to customer of another tenant', async () => {
      const customerId = await createCustomer('Tenant A');
      const foreignCustomer = await api()
        .post('/api/customers')
        .set('Authorization', `Bearer ${foreignAdminToken}`)
        .send({ first_name: 'Foreign', last_name: 'Payer' })
        .expect(201);

      const res = await asAdmin(api().patch(`/api/customers/${customerId}`))
        .send({ default_bill_to_customer_id: foreignCustomer.body.id })
        .expect(400);
      expect(res.body.code).toBe('CUSTOMER_BILL_TO_NOT_FOUND');
    });

    it.each([
      ['SALES', () => salesToken],
      ['TECH', () => techToken],
    ])('answers a %s session as the route role matrix says', async (role, token) => {
      const customerId = await createCustomer(`Role ${role}`);
      const payerId = await createCustomer(`Role payer ${role}`);

      const res = await api()
        .patch(`/api/customers/${customerId}`)
        .set('Authorization', `Bearer ${token()}`)
        .send({ default_bill_to_customer_id: payerId });

      expect(res.status).toBe(role === 'TECH' ? 403 : 200);
    });
  });

  describe('workshop order bill-to', () => {
    it('prefills the order bill-to from the customer default', async () => {
      const payerId = await createCustomer('Prefill Payer');
      const customerId = await createCustomer('Prefill', {
        default_bill_to_customer_id: payerId,
      });

      const res = await createOrder(customerId).then((r) => r);
      expect(res.status).toBe(201);
      expect(res.body.bill_to_customer_id).toBe(payerId);
    });

    it('leaves the bill-to empty when the customer has none (unchanged behaviour)', async () => {
      const customerId = await createCustomer('No payer');

      const res = await createOrder(customerId);
      expect(res.status).toBe(201);
      expect(res.body.bill_to_customer_id).toBeNull();
    });

    it('changes the bill-to until the order is invoiced, then rejects it', async () => {
      const customerId = await createCustomer('Edit');
      const payerId = await createCustomer('Edit payer');
      const order = await createOrder(customerId);
      const orderId = order.body.id as string;

      const changed = await asAdmin(api().patch(`/api/workshop/orders/${orderId}`))
        .send({ billToCustomerId: payerId })
        .expect(200);
      expect(changed.body.bill_to_customer_id).toBe(payerId);
      expect(changed.body.bill_to_customer.id).toBe(payerId);

      await prisma.workshopOrder.updateMany({
        where: { id: orderId, tenant_id: tenantId },
        data: { status: 'INVOICED' },
      });
      await asAdmin(api().patch(`/api/workshop/orders/${orderId}`))
        .send({ billToCustomerId: null })
        .expect(400);
    });

    it('never sets a bill-to customer of another tenant on an order', async () => {
      const customerId = await createCustomer('Order tenant');
      const foreignCustomer = await api()
        .post('/api/customers')
        .set('Authorization', `Bearer ${foreignAdminToken}`)
        .send({ first_name: 'Foreign', last_name: 'Order Payer' })
        .expect(201);
      const order = await createOrder(customerId);

      const res = await asAdmin(
        api().patch(`/api/workshop/orders/${order.body.id as string}`),
      )
        .send({ billToCustomerId: foreignCustomer.body.id })
        .expect(400);
      expect(res.body.code).toBe('CUSTOMER_BILL_TO_NOT_FOUND');
    });

    it('rejects deleting a customer used as bill-to on an order (restrict, no cascade)', async () => {
      const payerId = await createCustomer('Delete payer');
      const customerId = await createCustomer('Delete owner');
      const order = await createOrder(customerId, { billToCustomerId: payerId });
      expect(order.status).toBe(201);

      const res = await asAdmin(api().delete(`/api/customers/${payerId}`)).expect(409);
      expect(res.body.code).toBe('CUSTOMER_IS_BILL_TO');
      const stillThere = await prisma.workshopOrder.findFirst({
        where: { id: order.body.id as string, tenant_id: tenantId },
      });
      expect(stillThere?.bill_to_customer_id).toBe(payerId);
    });

    it('refuses a TECH session on the order update route with 403', async () => {
      const customerId = await createCustomer('Order role');
      const payerId = await createCustomer('Order role payer');
      const order = await createOrder(customerId);

      await api()
        .patch(`/api/workshop/orders/${order.body.id as string}`)
        .set('Authorization', `Bearer ${techToken}`)
        .send({ billToCustomerId: payerId })
        .expect(403);
    });
  });
});
