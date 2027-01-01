import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  deleteAuditLogsForTest,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Customer contact from the board (AUT-3756 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let testTenant: TestTenantResult;
  let adminToken: string;
  let adminUserId: string;
  let customerId: string;
  let otherTenantId: string | undefined;

  const api = () => request(app.getHttpServer());
  const adminAuth = () => ({ Authorization: `Bearer ${adminToken}` });

  async function setTenantMemberRole(role: 'ADMIN' | 'TECH') {
    await prisma.tenantMember.updateMany({
      where: { tenant_id: tenantId },
      data: { role },
    });
  }

  async function completeCustomerOrder(
    forCustomerId: string,
    notifyCustomer: boolean | 'omit' = true,
    withLine = false,
  ) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-RDY-${randomUUID()}`,
        customer_id: forCustomerId,
      },
    });
    const order = await api()
      .post('/api/workshop/orders')
      .set(adminAuth())
      .send({
        customerId: forCustomerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(adminAuth())
      .send({ title: 'Service' })
      .expect(201);
    if (withLine) {
      // An invoice draft needs something to bill.
      await api()
        .patch(
          `/api/workshop/orders/${orderId}/tasks/${task.body.id}/line-items`,
        )
        .set(adminAuth())
        .send({
          expectedLineItemsVersion: 0,
          items: [
            {
              type: 'LABOR',
              itemNo: 'LAB-1',
              description: 'Inspection',
              qty: 1,
              unitPrice: 100,
            },
          ],
        })
        .expect(200);
    }
    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${task.body.id}`)
      .set(adminAuth())
      .send({
        status: 'DONE',
        ...(notifyCustomer === 'omit' ? {} : { notifyCustomer }),
      })
      .expect(200);
    return orderId;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    adminToken = createTestAuthToken(authService, testTenant);
    await seedReadySellerAndAccountingProfile(prisma, tenantId);
    const adminUser = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: testTenant.firebaseUid },
      select: { id: true },
    });
    adminUserId = adminUser.id;
    const customer = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenantId,
        first_name: 'Max',
        last_name: 'Muster',
        email: 'ready@example.at',
        phone: '+43 660 1234567',
        type: 'PRIVATE',
        contact_email_ok: true,
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    await deleteAuditLogsForTest(prisma);
    await prisma.notificationOutbox.deleteMany();
    await prisma.invoiceItem.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.partsReservation.deleteMany();
    await prisma.workshopTaskLineItem.deleteMany();
    await prisma.workshopTask.deleteMany();
    await prisma.workshopOrder.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.customer.deleteMany();
    await prisma.invoiceSequence.deleteMany();
    if (otherTenantId) {
      await cleanupTestTenantGraph(basePrisma, otherTenantId);
    }
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const contact = (orderId: string) =>
    api()
      .get(`/api/workshop/orders/${orderId}/customer-contact`)
      .set(adminAuth());
  const record = (orderId: string, outcome: string) =>
    api()
      .post(`/api/workshop/orders/${orderId}/customer-contact`)
      .set(adminAuth())
      .send({ outcome });
  const sendEmail = (orderId: string) =>
    api()
      .post(`/api/workshop/orders/${orderId}/customer-contact/email`)
      .set(adminAuth());
  const kinds = async (orderId: string) => {
    const response = await api()
      .get(`/api/workshop/orders/${orderId}/communications`)
      .set(adminAuth())
      .expect(200);
    return response.body.data.map((row: { kind: string }) => row.kind);
  };
  const informedAt = async (orderId: string) => {
    const board = await api()
      .get('/api/workshop/board/active')
      .set(adminAuth())
      .expect(200);
    return board.body.completed.find(
      (row: { id: string }) => row.id === orderId,
    )?.informedAt;
  };

  async function createOpenOrder(pickupPromisedAt: Date) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2020,
        vin: `VIN-CON-${randomUUID()}`,
        customer_id: customerId,
      },
    });
    const order = await api()
      .post('/api/workshop/orders')
      .set(adminAuth())
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    await api()
      .patch(`/api/workshop/orders/${order.body.id}`)
      .set(adminAuth())
      .send({ pickupPromisedAt: pickupPromisedAt.toISOString() })
      .expect(200);
    return order.body.id as string;
  }

  it('records calls about a finished car and shows when the customer was informed', async () => {
    const orderId = await completeCustomerOrder(customerId, 'omit');
    expect((await contact(orderId).expect(200)).body).toEqual({
      phone: '+43 660 1234567',
      further_phones: [],
      email: 'ready@example.at',
      emailKind: 'READY',
    });
    expect(await informedAt(orderId)).toBeNull();

    await record(orderId, 'NOT_REACHED').expect(204);
    expect(await informedAt(orderId)).toBeNull();

    await record(orderId, 'REACHED').expect(204);
    expect(await informedAt(orderId)).toEqual(expect.any(String));
    expect(await kinds(orderId)).toEqual([
      'READY_PHONE',
      'CUSTOMER_NOT_REACHED',
    ]);
  });

  it('queues the ready email of a finished car, which counts as informed', async () => {
    const orderId = await completeCustomerOrder(customerId, 'omit');

    await sendEmail(orderId).expect(204);

    expect(await kinds(orderId)).toEqual(['READY_EMAIL']);
    expect(await informedAt(orderId)).toEqual(expect.any(String));
  });

  it('offers no ready email while the seller details are incomplete', async () => {
    const orderId = await completeCustomerOrder(customerId, 'omit');
    const { id, vat_id } = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
      select: { id: true, vat_id: true },
    });
    await prisma.legalEntity.update({ where: { id }, data: { vat_id: null } });
    try {
      expect((await contact(orderId).expect(200)).body).toMatchObject({
        email: null,
        emailKind: null,
      });
      const refused = await sendEmail(orderId).expect(422);
      expect(refused.body.code).toBe('READY_EMAIL_BLOCKED');
    } finally {
      await prisma.legalEntity.update({ where: { id }, data: { vat_id } });
    }
  });

  it('forgets an earlier call once the order is reopened and finished again', async () => {
    const orderId = await completeCustomerOrder(customerId, 'omit');
    await record(orderId, 'REACHED').expect(204);
    expect(await informedAt(orderId)).toEqual(expect.any(String));

    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(adminAuth())
      .send({ title: 'Nacharbeit' })
      .expect(201);
    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${task.body.id}`)
      .set(adminAuth())
      .send({ status: 'DONE' })
      .expect(200);

    expect(await informedAt(orderId)).toBeNull();
  });

  it('still offers the ready email after invoicing, and refuses once the car is gone', async () => {
    const orderId = await completeCustomerOrder(customerId, 'omit', true);
    const draft = await api()
      .post('/api/invoices/drafts')
      .set(adminAuth())
      .send({ workshopOrderId: orderId })
      .expect(201);
    await api()
      .patch(`/api/invoices/${draft.body.id}/issue`)
      .set(adminAuth())
      .expect(200);
    await sendEmail(orderId).expect(204);

    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { vehicle_handed_over_at: new Date() },
    });
    const refused = await record(orderId, 'REACHED').expect(409);
    expect(refused.body.code).toBe('CUSTOMER_CONTACT_NOT_APPLICABLE');
    await contact(orderId).expect(409);
  });

  it('announces a new pickup time of an open order by email and records the call', async () => {
    const orderId = await createOpenOrder(new Date(Date.now() + 86_400_000));
    expect((await contact(orderId).expect(200)).body.emailKind).toBe(
      'PICKUP_DELAY',
    );

    await sendEmail(orderId).expect(204);
    await record(orderId, 'REACHED').expect(204);

    expect(await kinds(orderId)).toEqual([
      'CUSTOMER_REACHED',
      'PICKUP_DELAY_EMAIL',
    ]);
  });

  it.each([
    ['the address is not confirmed', { contact_email_ok: false }],
    ['processing is restricted', { legacy_restricted_at: new Date() }],
  ])('offers no email while %s', async (_label, data) => {
    const orderId = await createOpenOrder(new Date(Date.now() + 86_400_000));
    await prisma.customer.update({ where: { id: customerId }, data });
    try {
      expect((await contact(orderId).expect(200)).body).toMatchObject({
        email: null,
        emailKind: null,
      });
      const refused = await sendEmail(orderId).expect(422);
      expect(refused.body.code).toBe('PICKUP_DELAY_EMAIL_BLOCKED');
      expect(await kinds(orderId)).toEqual([]);
    } finally {
      await prisma.customer.update({
        where: { id: customerId },
        data: { contact_email_ok: true, legacy_restricted_at: null },
      });
    }
  });

  it('answers 403 for a mechanic on all three routes', async () => {
    const orderId = await createOpenOrder(new Date(Date.now() + 86_400_000));
    await setTenantMemberRole('TECH');
    try {
      await contact(orderId).expect(403);
      await record(orderId, 'REACHED').expect(403);
      await sendEmail(orderId).expect(403);
    } finally {
      await setTenantMemberRole('ADMIN');
    }
  });

  it('answers 404 for an order of another tenant or another site', async () => {
    const orderId = await createOpenOrder(new Date(Date.now() + 86_400_000));
    const other = await createTestTenant(basePrisma);
    otherTenantId = other.tenantId;
    const otherAuth = {
      Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
    };
    await api()
      .get(`/api/workshop/orders/${orderId}/customer-contact`)
      .set(otherAuth)
      .expect(404);
    await api()
      .post(`/api/workshop/orders/${orderId}/customer-contact`)
      .set(otherAuth)
      .send({ outcome: 'REACHED' })
      .expect(404);

    const site = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const secondSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: site.legal_entity_id,
        name: 'Zweiter Standort',
        code: 'S2',
      },
    });
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { site_id: secondSite.id },
    });
    await contact(orderId).expect(404);
  });
});
