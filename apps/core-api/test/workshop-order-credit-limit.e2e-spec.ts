import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

/** Net prices; 20 % VAT makes 4,800 already used, and 6,000 or 6,500 for the order. */
const USED_NET = 4000;
const ORDER_NET = 5000;
const GROWN_NET = 5416.67;

describe('Workshop order above the credit limit (e2e, AUT-4907)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let siteId: string;
  let adminBearer: string;
  let techBearer: string;
  let mechanicId: string;
  let secondMechanicId: string;
  let sequence = 0;

  const http = () => request(app.getHttpServer());

  const newCustomer = async (data: object = {}) => {
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Max',
        last_name: 'Mustermann',
        address_street: 'Kundenstraße 2',
        address_zip: '1020',
        address_city: 'Wien',
        address_country: 'AT',
        ...data,
      },
    });
    return customer.id;
  };

  const newOrder = async (params: {
    customerId: string;
    billToCustomerId?: string;
    net: number;
    status?: 'SCHEDULED' | 'INTAKE';
    bearer?: 'WARRANTY';
  }) => {
    sequence += 1;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: params.customerId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    const scheduled = params.status === 'SCHEDULED';
    const start = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-4907-${sequence}`,
        status: params.status ?? 'INTAKE',
        customer_id: params.customerId,
        bill_to_customer_id: params.billToCustomerId,
        vehicle_id: vehicle.id,
        ...(scheduled
          ? {
              scheduled_start_at: start,
              scheduled_end_at: new Date(start.getTime() + 60 * 60 * 1000),
            }
          : {}),
        tasks: {
          create: {
            tenant_id: tenant.tenantId,
            title: 'Motor',
            sequence: 1,
            cost_bearer: params.bearer ?? 'CUSTOMER',
            line_items: {
              create: {
                tenant_id: tenant.tenantId,
                type: 'LABOR',
                item_no: 'AW1',
                description: 'Arbeit',
                quantity: 1,
                unit_price: params.net,
              },
            },
          },
        },
      },
      include: { tasks: { include: { line_items: true } } },
    });
    return {
      id: order.id,
      vehicleId: vehicle.id,
      taskId: order.tasks[0].id,
      lineId: order.tasks[0].line_items[0].id,
    };
  };

  /** A payer with a limit of 5,000 who already has 4,800 open on another order. */
  const payerNearLimit = async () => {
    const id = await newCustomer({
      payment_mode: 'ON_ACCOUNT',
      credit_limit: 5000,
    });
    await newOrder({ customerId: id, net: USED_NET });
    return id;
  };

  /** A finished order of 100 net, ready for an invoice draft. */
  const finishedOrder = async (customerId: string) => {
    const order = await newOrder({ customerId, net: 100 });
    await prisma.workshopTask.update({
      where: { id: order.taskId, tenant_id: tenant.tenantId },
      data: { status: 'DONE' },
    });
    await prisma.workshopOrder.update({
      where: { id: order.id, tenant_id: tenant.tenantId },
      data: { status: 'COMPLETED' },
    });
    return order.id;
  };

  const assign = (orderId: string, body: object = {}) =>
    http()
      .patch('/api/workshop/board/assign')
      .set('Authorization', adminBearer)
      .send({ orderId, mechanicId, ...body });
  const check = async (orderId: string) => {
    const res = await http()
      .get(`/api/workshop/orders/${orderId}/credit-limit`)
      .set('Authorization', adminBearer)
      .expect(200);
    return res.body.payers as Array<Record<string, string>>;
  };
  const confirm = (orderId: string, reason: string, bearer = adminBearer) =>
    http()
      .post(`/api/workshop/orders/${orderId}/credit-limit/confirm`)
      .set('Authorization', bearer)
      .send({ reason });
  const auditRows = (orderId: string) =>
    prisma.auditLog.findMany({
      where: {
        tenant_id: tenant.tenantId,
        entity_type: 'WorkshopOrder',
        entity_id: orderId,
        source: 'credit_limit_override',
      },
      orderBy: { occurred_at: 'asc' },
    });

  beforeAll(async () => {
    app = await createE2eApp();
    const basePrisma = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(basePrisma);
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const auth = app.get(AuthService);
    adminBearer = `Bearer ${createTestAuthToken(auth, tenant)}`;
    techBearer = await createSiteMemberBearer(
      basePrisma,
      auth,
      tenant,
      'TECH',
      siteId,
    );
    const mechanics = await Promise.all(
      ['Erste Mechanikerin', 'Zweiter Mechaniker'].map((name) =>
        prisma.employee.create({
          data: {
            tenant_id: tenant.tenantId,
            name,
            role: 'MECHANIC',
            is_active: true,
          },
        }),
      ),
    );
    [mechanicId, secondMechanicId] = mechanics.map((mechanic) => mechanic.id);
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  it('WHEN work above the limit is released THEN limit, used amount and this order are shown, counted once', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });

    const refused = await assign(order.id).expect(409);

    expect(refused.body.code).toBe('CUSTOMER_CREDIT_LIMIT_EXCEEDED');
    expect(refused.body.params).toMatchObject({
      orderId: order.id,
      limit: '5000.00',
      used: '4800.00',
      documentAmount: '6000.00',
    });
    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: order.id, tenant_id: tenant.tenantId },
    });
    expect(stored.mechanic_id).toBeNull();
  });

  it('WHEN the adviser gives a reason THEN the work is released and person, time, amount and reason are logged', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });

    await assign(order.id, { creditLimitReason: 'Stammkunde' }).expect(200);

    const [row] = await auditRows(order.id);
    expect(row.actor_user_id).not.toBeNull();
    expect(row.occurred_at).toBeInstanceOf(Date);
    expect(row.after).toMatchObject({
      customer_id: payer,
      documentAmount: '6000.00',
      reason: 'Stammkunde',
    });
  });

  it('WHEN the confirmed order stays or grows THEN it is asked again only above the confirmed amount', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });
    await assign(order.id, { creditLimitReason: 'Stammkunde' }).expect(200);

    expect(await check(order.id)).toEqual([]);
    await assign(order.id, { mechanicId: secondMechanicId }).expect(200);

    // A part added by the mechanic: the adviser gets the hint on the order.
    await prisma.workshopTaskLineItem.update({
      where: { id: order.lineId, tenant_id: tenant.tenantId },
      data: { unit_price: GROWN_NET },
    });
    expect(await check(order.id)).toEqual([
      expect.objectContaining({ payerId: payer, documentAmount: '6500.00' }),
    ]);
    await assign(order.id).expect(409);

    const confirmed = await confirm(order.id, 'Nachtrag ok').expect(200);
    expect(confirmed.body.payers).toEqual([]);
    expect(await auditRows(order.id)).toHaveLength(2);
    await assign(order.id).expect(200);
  });

  it('WHEN the adviser starts a task above the limit THEN a reason is asked first', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });
    const start = (body: object) =>
      http()
        .patch(`/api/workshop/orders/${order.id}/tasks/${order.taskId}`)
        .set('Authorization', adminBearer)
        .send({ status: 'IN_PROGRESS', ...body });

    await start({}).expect(409);
    await start({ creditLimitReason: 'Stammkunde' }).expect(200);
  });

  it('WHEN a booked order is accepted above the limit THEN a reason is asked and the booking stays until then', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({
      customerId: payer,
      net: ORDER_NET,
      status: 'SCHEDULED',
    });
    const accept = (body: object) =>
      http()
        .post('/api/workshop/orders')
        .set('Authorization', adminBearer)
        .send({
          customerId: payer,
          vehicleId: order.vehicleId,
          scheduledOrderId: order.id,
          odometer: 1000,
          fuelLevel: 50,
          reportedIssue: 'Motor',
          ...body,
        });

    await accept({}).expect(409);
    const booked = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: order.id, tenant_id: tenant.tenantId },
    });
    expect(booked.status).toBe('SCHEDULED');

    const taken = await accept({ creditLimitReason: 'Stammkunde' }).expect(201);
    expect(taken.body.status).toBe('INTAKE');
    expect(await auditRows(order.id)).toHaveLength(1);
  });

  it('WHEN an insurer or leasing company pays THEN its limit counts, not the driver’s', async () => {
    const driver = await newCustomer({
      payment_mode: 'ON_ACCOUNT',
      credit_limit: 1,
    });
    const company = await payerNearLimit();
    const free = await newCustomer({ payment_mode: 'ON_ACCOUNT' });

    const paidByCompany = await newOrder({
      customerId: driver,
      billToCustomerId: company,
      net: ORDER_NET,
    });
    const refused = await assign(paidByCompany.id).expect(409);
    expect(refused.body.params.used).toBe('4800.00');

    const paidByOther = await newOrder({
      customerId: driver,
      billToCustomerId: free,
      net: ORDER_NET,
    });
    await assign(paidByOther.id).expect(200);
  });

  it('WHEN the order is warranty work or no limit is entered THEN nothing is asked', async () => {
    const payer = await payerNearLimit();
    const warranty = await newOrder({
      customerId: payer,
      net: ORDER_NET,
      bearer: 'WARRANTY',
    });
    await assign(warranty.id).expect(200);
    expect(await check(warranty.id)).toEqual([]);

    const unlimited = await newCustomer({ payment_mode: 'ON_ACCOUNT' });
    const order = await newOrder({ customerId: unlimited, net: 100000 });
    await assign(order.id).expect(200);
    expect(await auditRows(order.id)).toEqual([]);
  });

  const patch = (orderId: string, body: object) =>
    http()
      .patch(`/api/workshop/orders/${orderId}`)
      .set('Authorization', adminBearer)
      .send(body);

  it('WHEN the order change fails after the check THEN nothing counts as confirmed', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });

    await patch(order.id, {
      mechanicId,
      notes: 'neu',
      expectedNotes: 'anders',
      creditLimitReason: 'Stammkunde',
    }).expect(409);

    expect(await auditRows(order.id)).toEqual([]);
    await patch(order.id, { mechanicId }).expect(409);
    await patch(order.id, {
      mechanicId,
      creditLimitReason: 'Stammkunde',
    }).expect(200);
    expect(await auditRows(order.id)).toHaveLength(1);
  });

  it('WHEN the payer changes together with the mechanic THEN the new payer’s limit counts', async () => {
    const free = await newCustomer({ payment_mode: 'ON_ACCOUNT' });
    const company = await payerNearLimit();
    const order = await newOrder({ customerId: free, net: ORDER_NET });

    const refused = await patch(order.id, {
      mechanicId,
      billToCustomerId: company,
    }).expect(409);

    expect(refused.body.params.used).toBe('4800.00');
  });

  it('WHEN the work moves to warranty after the approval THEN the customer is not asked', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });
    await prisma.workshopEstimate.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        workshop_order_id: order.id,
        estimate_number: 'KV-4907-1',
        year: new Date().getFullYear(),
        versions: {
          create: {
            tenant_id: tenant.tenantId,
            version: 1,
            status: 'APPROVED',
            total_net: ORDER_NET,
            total_tax: 1000,
            total_gross: 6000,
            snapshot: {},
          },
        },
      },
    });
    await prisma.workshopTask.update({
      where: { id: order.taskId, tenant_id: tenant.tenantId },
      data: { cost_bearer: 'WARRANTY' },
    });

    expect(await check(order.id)).toEqual([]);
  });

  it('WHEN work is added after the invoice THEN only the unbilled work is this order', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });
    const byId = { id: order.id, tenant_id: tenant.tenantId };
    await prisma.workshopTask.update({
      where: { id: order.taskId, tenant_id: tenant.tenantId },
      data: { status: 'DONE' },
    });
    await prisma.workshopOrder.update({
      where: byId,
      data: { status: 'COMPLETED' },
    });
    const draft = await http()
      .post('/api/invoices/drafts')
      .set('Authorization', adminBearer)
      .send({ workshopOrderId: order.id })
      .expect(201);
    // Issued as stored: issuing itself needs a complete seller identity, which is not this test's subject.
    await prisma.invoice.update({
      where: { id: draft.body.id, tenant_id: tenant.tenantId },
      data: { status: 'ISSUED' },
    });
    await prisma.workshopOrder.update({
      where: byId,
      data: {
        status: 'IN_PROGRESS',
        billing_round: { increment: 1 },
        tasks: {
          create: {
            tenant_id: tenant.tenantId,
            title: 'Nachtrag',
            sequence: 2,
            line_items: {
              create: {
                tenant_id: tenant.tenantId,
                type: 'LABOR',
                item_no: 'AW2',
                description: 'Nacharbeit',
                quantity: 1,
                unit_price: 100,
              },
            },
          },
        },
      },
    });

    expect(await check(order.id)).toEqual([
      expect.objectContaining({ used: '10800.00', documentAmount: '120.00' }),
    ]);
  });

  it('WHEN a goodwill payer takes part of the order THEN each payer is checked for its own part', async () => {
    const customer = await payerNearLimit();
    const maker = await newCustomer({
      payment_mode: 'ON_ACCOUNT',
      credit_limit: 100,
    });
    const order = await newOrder({ customerId: customer, net: ORDER_NET });
    await prisma.workshopTask.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: order.id,
        title: 'Kulanz',
        sequence: 2,
        cost_bearer: 'GOODWILL',
        payer_customer_id: maker,
        line_items: {
          create: {
            tenant_id: tenant.tenantId,
            type: 'LABOR',
            item_no: 'AW3',
            description: 'Kulanzarbeit',
            quantity: 1,
            unit_price: 200,
          },
        },
      },
    });
    const split = (split_invoicing_enabled: boolean) =>
      prisma.financeSettings.upsert({
        where: { tenant_id: tenant.tenantId },
        create: {
          tenant_id: tenant.tenantId,
          workshop_order_prefix: 'WO-{YYYY}-',
          split_invoicing_enabled,
        },
        update: { split_invoicing_enabled },
      });
    await split(true);
    try {
      const payers = await check(order.id);
      expect(payers).toHaveLength(2);
      expect(payers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            payerId: customer,
            documentAmount: '6000.00',
          }),
          expect.objectContaining({
            payerId: maker,
            documentAmount: '240.00',
          }),
        ]),
      );
      await confirm(order.id, 'beide ok').expect(200);
      expect(await auditRows(order.id)).toHaveLength(2);
    } finally {
      await split(false);
    }
  });

  it('WHEN down payments are unpaid THEN only this order’s one is left out of the used amount', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });
    const other = await newOrder({ customerId: payer, net: 0 });
    for (const workshopOrderId of [order.id, other.id]) {
      const carrier = await finishedOrder(payer);
      const draft = await http()
        .post('/api/invoices/drafts')
        .set('Authorization', adminBearer)
        .send({ workshopOrderId: carrier })
        .expect(201);
      // Stored as a down payment of the order: an issued invoice that carries no order itself.
      await prisma.invoice.update({
        where: { id: draft.body.id, tenant_id: tenant.tenantId },
        data: { status: 'ISSUED', workshop_order_id: null },
      });
      // The order that only lent its lines to the draft must not count as open work.
      await prisma.workshopOrder.update({
        where: { id: carrier, tenant_id: tenant.tenantId },
        data: { status: 'CANCELLED' },
      });
      await prisma.invoiceDownPayment.create({
        data: {
          tenant_id: tenant.tenantId,
          invoice_id: draft.body.id,
          workshop_order_id: workshopOrderId,
        },
      });
    }

    // 4,800 open plus the 120 down payment of the other order.
    expect(await check(order.id)).toEqual([
      expect.objectContaining({ used: '4920.00' }),
    ]);
  });

  it('WHEN the work is internal THEN nothing is asked', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });
    await prisma.workshopTask.update({
      where: { id: order.taskId, tenant_id: tenant.tenantId },
      data: { cost_bearer: 'INTERNAL' },
    });

    expect(await check(order.id)).toEqual([]);
    await assign(order.id).expect(200);
  });

  it('WHEN the payer is blocked by hand THEN a reason for the limit does not lift the block', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({
      customerId: payer,
      net: ORDER_NET,
      status: 'SCHEDULED',
    });
    await prisma.customer.update({
      where: { id: payer, tenant_id: tenant.tenantId },
      data: { block_level: 'ALL', block_reason: 'Offene Rechnungen' },
    });

    const refused = await http()
      .post('/api/workshop/orders')
      .set('Authorization', adminBearer)
      .send({
        customerId: payer,
        vehicleId: order.vehicleId,
        scheduledOrderId: order.id,
        odometer: 1000,
        fuelLevel: 50,
        reportedIssue: 'Motor',
        creditLimitReason: 'Stammkunde',
      });

    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.body.code).toMatch(/BLOCKED/);
    expect(await auditRows(order.id)).toEqual([]);
  });

  it('WHEN a mechanic starts work on an order above the limit THEN the mechanic is not stopped', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });
    const user = await prisma.user.findFirstOrThrow({
      where: {
        firebaseUid: `e2e-tech-${tenant.tenantId}`,
        active_tenant_id: tenant.tenantId,
      },
    });
    const own = await prisma.employee.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Eigene Mechanikerin',
        role: 'MECHANIC',
        is_active: true,
        user_id: user.id,
      },
    });
    await prisma.workshopOrder.update({
      where: { id: order.id, tenant_id: tenant.tenantId },
      data: { mechanic_id: own.id },
    });
    await prisma.workshopTask.update({
      where: { id: order.taskId, tenant_id: tenant.tenantId },
      data: { mechanic_id: own.id },
    });

    await prisma.attendanceEvent.create({
      data: {
        tenant_id: tenant.tenantId,
        employee_id: own.id,
        type: 'CLOCK_IN',
        source: 'SELF',
        occurred_at: new Date(Date.now() - 60_000),
      },
    });

    const started = await http()
      .post(`/api/mechanic/tasks/${order.taskId}/start`)
      .set('Authorization', techBearer)
      .send({});

    expect(started.body.code).toBeUndefined();
    expect([200, 201]).toContain(started.status);
  });

  it('WHEN an order above the limit is invoiced THEN the invoice is issued', async () => {
    const payer = await payerNearLimit();
    const orderId = await finishedOrder(payer);
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, workshop_order_id: orderId },
    });
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, workshop_task_id: task.id },
    });
    await prisma.workshopTaskLineItem.update({
      where: { id: line.id, tenant_id: tenant.tenantId },
      data: { unit_price: ORDER_NET },
    });
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    const draft = await http()
      .post('/api/invoices/drafts')
      .set('Authorization', adminBearer)
      .send({ workshopOrderId: orderId })
      .expect(201);

    const issued = await http()
      .patch(`/api/invoices/${draft.body.id}/issue`)
      .set('Authorization', adminBearer);

    expect(issued.body).toMatchObject({ status: 'ISSUED' });
  });

  it('WHEN a mechanic asks for or confirms the credit limit THEN the answer is 403', async () => {
    const payer = await payerNearLimit();
    const order = await newOrder({ customerId: payer, net: ORDER_NET });

    await http()
      .get(`/api/workshop/orders/${order.id}/credit-limit`)
      .set('Authorization', techBearer)
      .expect(403);
    await confirm(order.id, 'Ich', techBearer).expect(403);
  });
});
