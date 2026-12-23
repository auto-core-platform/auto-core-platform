import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  LOANER_FEE_NOT_CUSTOMER_BORNE,
  LOANER_FEE_NOT_OPEN,
  LOANER_ORDER_CUSTOMER_MISMATCH,
  LOANER_ORDER_NOT_OPEN,
} from '../src/loaner-vehicles/loaner.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_RATE_CENTS = 3900;

/** AUT-3985: loaner cost that is not on a workshop order is listed until invoiced or waived. */
describe('Open loaner cost (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let prisma: PrismaService;
  let authToken: string;
  let siteId: string;
  let customerId: string;
  let loanerVehicleId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(basePrisma, 'loaner-fees');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    authToken = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    customerId = (await createCustomer('demo')).id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2022,
        plate: 'W-FEE1',
      },
    });
    const fleet = await api('post', '/api/workshop/loaner-vehicles')
      .send({
        vehicleId: vehicle.id,
        displayName: 'Pool Fabia',
        dailyRateCents: DAILY_RATE_CENTS,
      })
      .expect(201);
    loanerVehicleId = fleet.body.id;
  });

  afterEach(async () => {
    if (tenant?.tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId).catch(
        () => undefined,
      );
    }
  });

  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  function api(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    token = authToken,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  }

  function createCustomer(name: string) {
    return prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: name,
        last_name: 'customer',
        type: 'PRIVATE',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
  }

  async function createOrder(
    status: 'IN_PROGRESS' | 'COMPLETED' | 'INVOICED' = 'IN_PROGRESS',
    owner = customerId,
  ) {
    const car = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: owner,
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    return prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        customer_id: owner,
        vehicle_id: car.id,
        order_number: `WO-${randomUUID().slice(0, 8)}`,
        status,
      },
    });
  }

  /** Booked and handed over around "now", so the return bills one day. */
  async function handOver(overrides: Record<string, unknown> = {}) {
    const now = Date.now();
    const booking = await api('post', '/api/workshop/loaner-bookings')
      .send({
        loanerVehicleId,
        customerId,
        plannedFrom: new Date(now - 60_000).toISOString(),
        plannedTo: new Date(now + DAY_MS / 2).toISOString(),
        ...overrides,
      })
      .expect(201);
    await api(
      'post',
      `/api/workshop/loaner-bookings/${booking.body.id}/hand-over`,
    )
      .send({ odometerOut: 1000, fuelOut: 80, driverLicenceChecked: true })
      .expect(201);
    return booking.body.id as string;
  }

  function returnLoan(id: string, extra: Record<string, unknown> = {}) {
    return api('post', `/api/workshop/loaner-bookings/${id}/return`).send({
      odometerIn: 1100,
      fuelIn: 80,
      ...extra,
    });
  }

  async function openFees(token = authToken) {
    const response = await api('get', '/api/workshop/loaner-fees', token).expect(
      200,
    );
    return response.body.data as Array<{
      booking: { id: string };
      amountCents?: number;
      costBearer: string;
    }>;
  }

  const invoiceFee = (id: string, token = authToken) =>
    api('post', `/api/workshop/loaner-fees/${id}/invoice`, token);
  const waiveFee = (id: string, reason: string, token = authToken) =>
    api('post', `/api/workshop/loaner-fees/${id}/waive`, token).send({
      reason,
    });

  it('lists a return without order and invoices it exactly once as a draft', async () => {
    const id = await handOver();
    const returned = await returnLoan(id).expect(201);
    expect(returned.body.feeOutcome).toBe('NO_ORDER');
    await expect(openFees()).resolves.toEqual([
      expect.objectContaining({
        booking: expect.objectContaining({ id }),
        amountCents: DAILY_RATE_CENTS,
        costBearer: 'CUSTOMER',
      }),
    ]);

    const statuses = (
      await Promise.all([invoiceFee(id), invoiceFee(id)])
    ).map((response) => response.status);
    expect(statuses).toContain(201);

    const invoices = await prisma.invoice.findMany({
      where: { tenant_id: tenant.tenantId },
      include: { items: true },
    });
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({
      status: 'DRAFT',
      customer_id: customerId,
    });
    expect(Number(invoices[0].total_net)).toBe(39);
    expect(invoices[0].items[0].description).toContain('Pool Fabia');
    await expect(openFees()).resolves.toEqual([]);
    await invoiceFee(id)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe(LOANER_FEE_NOT_OPEN));

    // A discarded draft brings the cost back and is invoiced from the same sales order.
    await api('delete', `/api/invoices/${invoices[0].id}`).expect(200);
    await expect(openFees()).resolves.toHaveLength(1);
    await invoiceFee(id).expect(201);
    await expect(
      prisma.salesOrder.count({ where: { tenant_id: tenant.tenantId } }),
    ).resolves.toBe(1);
  });

  it('lists a return after the order was invoiced', async () => {
    const order = await createOrder();
    const id = await handOver({ workshopOrderId: order.id });
    await prisma.workshopOrder.update({
      where: { id: order.id },
      data: { status: 'INVOICED' },
    });
    const returned = await returnLoan(id).expect(201);
    expect(returned.body.feeOutcome).toBe('ORDER_INVOICED');
    await expect(openFees()).resolves.toHaveLength(1);
  });

  it('links an order of the same customer during the loan and books the return on it', async () => {
    const id = await handOver();
    const foreign = await createOrder(
      'IN_PROGRESS',
      (await createCustomer('other')).id,
    );
    const invoiced = await createOrder('INVOICED');
    const own = await createOrder('COMPLETED');
    const link = (workshopOrderId: string) =>
      api('patch', `/api/workshop/loaner-bookings/${id}`).send({
        workshopOrderId,
      });

    await link(foreign.id)
      .expect(400)
      .expect((res) =>
        expect(res.body.code).toBe(LOANER_ORDER_CUSTOMER_MISMATCH),
      );
    await link(invoiced.id)
      .expect(400)
      .expect((res) => expect(res.body.code).toBe(LOANER_ORDER_NOT_OPEN));
    const linked = await link(own.id).expect(200);
    expect(linked.body.workshopOrderId).toBe(own.id);

    const returned = await returnLoan(id).expect(201);
    expect(returned.body.feeOutcome).toBe('ATTACHED');
    await expect(openFees()).resolves.toEqual([]);
    await invoiceFee(id).expect(409);

    // Removing the line from the order makes the cost open again.
    await prisma.workshopTaskLineItem.deleteMany({
      where: { tenant_id: tenant.tenantId, item_no: 'LEIH' },
    });
    await expect(openFees()).resolves.toHaveLength(1);
  });

  it('links an order chosen in the return and refuses another customer', async () => {
    const id = await handOver();
    const foreign = await createOrder(
      'IN_PROGRESS',
      (await createCustomer('other')).id,
    );
    await returnLoan(id, { workshopOrderId: foreign.id })
      .expect(400)
      .expect((res) =>
        expect(res.body.code).toBe(LOANER_ORDER_CUSTOMER_MISMATCH),
      );
    const own = await createOrder();
    const returned = await returnLoan(id, { workshopOrderId: own.id }).expect(
      201,
    );
    expect(returned.body).toMatchObject({
      feeOutcome: 'ATTACHED',
      workshopOrderId: own.id,
    });
    await expect(openFees()).resolves.toEqual([]);

    // A cancelled order never bills its line.
    await prisma.workshopOrder.update({
      where: { id: own.id },
      data: { status: 'CANCELLED' },
    });
    await expect(openFees()).resolves.toHaveLength(1);
  });

  it('waives with a reason only and never invoices a waived or warranty cost', async () => {
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenant.tenantId },
      update: { split_invoicing_enabled: true },
      create: {
        tenant_id: tenant.tenantId,
        fiscal_year_start_month: 1,
        next_invoice_number: 1,
        invoice_prefix: 'RE-{YYYY}-',
        workshop_order_prefix: 'WO-{YYYY}-',
        split_invoicing_enabled: true,
      },
    });
    const id = await handOver();
    await returnLoan(id, {
      costBearer: 'WARRANTY',
      feeReason: 'Garantiefall',
    }).expect(201);
    await invoiceFee(id)
      .expect(409)
      .expect((res) =>
        expect(res.body.code).toBe(LOANER_FEE_NOT_CUSTOMER_BORNE),
      );
    await waiveFee(id, '   ').expect(400);
    await waiveFee(id, 'Kulanz').expect(201);
    await expect(openFees()).resolves.toEqual([]);
    await waiveFee(id, 'Kulanz').expect(409);
    await invoiceFee(id).expect(409);
    await expect(
      prisma.loanerBooking.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, id },
      }),
    ).resolves.toMatchObject({ fee_waived_reason: 'Kulanz' });
  });

  it('keeps the list to its tenant', async () => {
    const id = await handOver();
    await returnLoan(id).expect(201);
    const other = await createTestTenant(basePrisma, 'loaner-fees-other');
    const otherToken = createTestAuthToken(authService, other);
    await expect(openFees(otherToken)).resolves.toEqual([]);
    await invoiceFee(id, otherToken).expect(409);
    await waiveFee(id, 'x', otherToken).expect(409);
    await cleanupTestTenantGraph(basePrisma, other.tenantId).catch(
      () => undefined,
    );
  });

  it.each([
    ['SALES', 200, 201],
    ['ACCOUNTING', 200, 403],
    ['TECH', 403, 403],
  ] as const)(
    'answers %s with %i on the list and %i on the waiver',
    async (role, listStatus, writeStatus) => {
      const id = await handOver();
      await returnLoan(id).expect(201);
      const uid = `loaner-fee-${role}-${randomUUID()}`;
      let token = '';
      await runWithTenantContext(tenant.tenantId, async () => {
        const user = await basePrisma.user.create({
          data: { firebaseUid: uid, email: `${uid}@test.local` },
        });
        await seedTestTenantMember(basePrisma, {
          tenantId: tenant.tenantId,
          userId: user.id,
          role,
        });
        await prisma.siteMembership.create({
          data: {
            tenant_id: tenant.tenantId,
            user_id: user.id,
            site_id: siteId,
            is_active: true,
          },
        });
        await basePrisma.user.update({
          where: { id: user.id },
          data: { active_site_id: siteId },
        });
        token = authService.createTestToken({
          sub: uid,
          email: user.email,
          tenantId: tenant.tenantId,
          role,
        });
      });

      await api('get', '/api/workshop/loaner-fees', token).expect(listStatus);
      if (writeStatus === 403) await invoiceFee(id, token).expect(403);
      await waiveFee(id, 'Kulanz', token).expect(writeStatus);
    },
  );
});
