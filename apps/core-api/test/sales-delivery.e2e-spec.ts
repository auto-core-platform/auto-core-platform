import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { TenantMemberRole, TransactionType } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { installTypst } from '../src/pdf-typst/typst-pdf.spec.support.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { calendarDateInTimeZone } from '../src/sales/helpers/invoice-number.helpers.js';
import { createCompanyPayer } from './bill-to-test-utils.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  activateTestSite,
  createRoleBearer,
  runInTestSession,
  teardownTestSuite,
} from './helpers/role-session.js';
import {
  createPickBin,
  createStockedPart,
} from './helpers/sales-pick-fixtures.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { asBinary } from './support/binary-response.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

interface UnbilledRow {
  recipient_customer_id: string;
}

/** AUT-4530: counter handover with a delivery note, billed later with the collective invoice. */
describe('Counter handover with a delivery note (AUT-4530, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let binId: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const http = (
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    bearer = token,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  const setFlag = (enabled: boolean) =>
    prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { counter_collective_billing_enabled: enabled },
      select: { id: true },
    });

  /** A new customer per case, so a repeated run of a case finds no rows of its first run. */
  const collectiveCustomer = async () => {
    const { id } = await seedInvoiceReadyCustomer(
      tenantPrisma(),
      tenant.tenantId,
    );
    await tenantPrisma().customer.update({
      where: { id },
      data: { counter_collective_billing: true },
      select: { id: true },
    });
    return id;
  };

  /** A fresh article with 5 units in stock. */
  const stockedPart = () =>
    createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger: app.get(LedgerService),
      inSession: (fn) => runInTestSession(tenant, siteId, fn),
      binId,
      skuPrefix: 'AUT4530',
    });

  /** A draft order of one part at 12.50 net, plus the extra lines. */
  const draftOrder = async (
    customerId: string,
    partId: string,
    quantity: number,
    billToCustomerId?: string,
    extraItems: object[] = [],
  ) => {
    const created = await http('post', '/sales-orders')
      .send({
        customer_id: customerId,
        billToCustomerId,
        items: [
          {
            catalog_item_id: partId,
            description: 'Oil filter',
            quantity,
            unit_price: 12.5,
            tax_rate: 20,
          },
          ...extraItems,
        ],
      })
      .expect(201);
    return created.body.id as string;
  };

  const confirmedOrder = async (...args: Parameters<typeof draftOrder>) => {
    const id = await draftOrder(...args);
    await http('patch', `/sales-orders/${id}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    return id;
  };

  const handOver = (
    orderId: string,
    {
      key = randomUUID(),
      body = {},
      bearer = token,
    }: { key?: string; body?: object; bearer?: string } = {},
  ) =>
    http('post', `/sales-orders/${orderId}/hand-over`, bearer)
      .set('Idempotency-Key', key)
      .send(body);

  const onHand = async (partId: string) => {
    const stocks = await tenantPrisma().inventoryStock.findMany({
      where: { catalog_item_id: partId },
    });
    return stocks.reduce((sum, row) => sum + Number(row.quantity_on_hand), 0);
  };

  const issuesOf = (partId: string) =>
    tenantPrisma().inventoryTransaction.findMany({
      where: { item_id: partId, type: 'SALE_ISSUE' },
      select: {
        id: true,
        reference_id: true,
        quantity: true,
        cost_basis: true,
        reversal_of_transaction_id: true,
      },
      orderBy: { seq: 'asc' },
    });

  const statusOf = async (orderId: string) =>
    (
      await tenantPrisma().salesOrder.findFirstOrThrow({
        where: { id: orderId },
        select: { status: true },
      })
    ).status;

  const deliveriesOf = (orderId: string) =>
    tenantPrisma().salesDelivery.findMany({
      where: { sales_order_id: orderId },
      include: { lines: { include: { stock_bookings: true } } },
    });

  const unbilledOf = async (customerId: string) => {
    const res = await http('get', '/sales/invoices/billable-orders').expect(
      200,
    );
    return (res.body.unbilled_deliveries as UnbilledRow[]).filter(
      (row) => row.recipient_customer_id === customerId,
    );
  };

  beforeAll(async () => {
    installTypst();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut4530');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    const db = tenantPrisma();
    await seedReadySellerAndAccountingProfile(db, tenant.tenantId);
    binId = await createPickBin(db, tenant.tenantId, siteId, 'W-4530');
  });

  beforeEach(() => setFlag(true));

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  it('WHEN 4 of 5 filters are handed over THEN one is left, the order is delivered and has no invoice (cases 2 and 8)', async () => {
    const customerId = await collectiveCustomer();
    const partId = await stockedPart();
    const orderId = await confirmedOrder(customerId, partId, 4);
    const detail = await http('get', `/sales-orders/${orderId}`).expect(200);
    expect(detail.body).toMatchObject({
      delivery: null,
      handover_offered: true,
    });

    const res = await handOver(orderId, {
      body: {
        picked_up_by: '  Anna Abholer ',
        expectedUpdatedAt: detail.body.updatedAt,
      },
    }).expect(201);

    expect(res.body).toEqual({
      id: expect.any(String),
      sales_order_id: orderId,
      delivery_number: expect.stringMatching(/^LS-\d{4}-\d{6}$/),
      delivery_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      picked_up_by: 'Anna Abholer',
    });
    expect(await onHand(partId)).toBe(1);
    expect(await statusOf(orderId)).toBe('DELIVERED');
    expect(
      await tenantPrisma().invoice.count({
        where: { sales_order_id: orderId },
      }),
    ).toBe(0);

    const [issue, ...others] = await issuesOf(partId);
    expect(others).toEqual([]);
    expect(issue.reference_id).toBe(res.body.delivery_number);
    expect(Number(issue.quantity)).toBe(-4);

    // A later catalog price does not reach the delivery.
    await tenantPrisma().catalogItem.updateMany({
      where: { id: partId, tenant_id: tenant.tenantId },
      data: { retail_price: 99 },
    });
    const [delivery] = await deliveriesOf(orderId);
    expect(delivery.delivery_date.toISOString().slice(0, 10)).toBe(
      calendarDateInTimeZone(delivery.delivered_at, 'Europe/Vienna'),
    );
    expect(delivery.recipient_customer_id).toBe(customerId);
    expect(delivery.lines).toHaveLength(1);
    expect(delivery.lines[0].net_amount.toFixed(2)).toBe('50.00');
    expect(
      delivery.lines[0].stock_bookings.map(
        (row) => row.inventory_transaction_id,
      ),
    ).toEqual([issue.id]);

    // Who picked the goods up is personal data and stays out of the audit log.
    const audit = await tenantPrisma().auditLog.findMany({
      where: { tenant_id: tenant.tenantId, entity_id: orderId },
    });
    expect(audit.map((row) => row.source)).toContain('sales_order_handover');
    expect(JSON.stringify(audit)).not.toContain('Anna Abholer');
  });

  it('WHEN the same key is sent twice or at once THEN there is one delivery and one booking (case 11)', async () => {
    const customerId = await collectiveCustomer();
    const partId = await stockedPart();
    const orderId = await confirmedOrder(customerId, partId, 2);
    const key = randomUUID();

    const [first, second] = await Promise.all([
      handOver(orderId, { key }),
      handOver(orderId, { key }),
    ]);
    const repeated = await handOver(orderId, { key });

    expect([first.status, second.status, repeated.status]).toEqual([
      201, 201, 201,
    ]);
    expect(second.body).toEqual(first.body);
    expect(repeated.body).toEqual(first.body);
    expect(await deliveriesOf(orderId)).toHaveLength(1);
    expect(await issuesOf(partId)).toHaveLength(1);
    expect(await onHand(partId)).toBe(3);

    const other = await confirmedOrder(customerId, partId, 1);
    const reused = await handOver(other, { key }).expect(409);
    expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    const again = await handOver(orderId).expect(409);
    expect(again.body.code).toBe('SALES_ORDER_ALREADY_DELIVERED');
    expect(await onHand(partId)).toBe(3);
  });

  it('WHEN the key is missing THEN the request is refused', async () => {
    const orderId = await confirmedOrder(
      await collectiveCustomer(),
      await stockedPart(),
      1,
    );

    const res = await http('post', `/sales-orders/${orderId}/hand-over`)
      .send({})
      .expect(400);

    expect(res.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect(await statusOf(orderId)).toBe('CONFIRMED');
  });

  it('WHEN setting and flag are switched off later THEN the delivery stays in the unbilled list and its note prints (case 16)', async () => {
    const customerId = await collectiveCustomer();
    const orderId = await confirmedOrder(customerId, await stockedPart(), 4);
    const { body } = await handOver(orderId).expect(201);

    await tenantPrisma().customer.update({
      where: { id: customerId },
      data: { counter_collective_billing: false },
      select: { id: true },
    });
    await setFlag(false);

    expect(await unbilledOf(customerId)).toEqual([
      expect.objectContaining({
        site_id: siteId,
        month: body.delivery_date.slice(0, 7),
        delivery_count: 1,
        net: '50.00',
        gross: '60.00',
        oldest_delivery_date: body.delivery_date,
      }),
    ]);
    await asBinary(
      http('get', `/sales-orders/${orderId}/document/delivery-note`),
    ).expect(200);
    const detail = await http('get', `/sales-orders/${orderId}`).expect(200);
    expect(detail.body).toMatchObject({
      delivery: { delivery_number: body.delivery_number },
      handover_offered: false,
    });
  });

  it('WHEN the customer is blocked THEN only an owner with a reason can hand over (case 17)', async () => {
    const customerId = await collectiveCustomer();
    const orderId = await confirmedOrder(customerId, await stockedPart(), 1);
    await tenantPrisma().customer.update({
      where: { id: customerId },
      data: { block_level: 'INVOICING', block_reason: 'Zahlungsverzug' },
      select: { id: true },
    });
    const bearerOf = (role: TenantMemberRole) =>
      createRoleBearer(app, prisma, tenant, siteId, role);
    const sales = await bearerOf(TenantMemberRole.SALES);
    const owner = await bearerOf(TenantMemberRole.OWNER);
    const body = {
      overrideCustomerBlock: true,
      blockOverrideReason: 'Paid this morning',
    };

    const blocked = await handOver(orderId, { bearer: sales }).expect(400);
    expect(blocked.body.code).toBe('CUSTOMER_BLOCKED_INVOICING');
    const forbidden = await handOver(orderId, { bearer: sales, body }).expect(
      403,
    );
    expect(forbidden.body.code).toBe('CUSTOMER_BLOCK_OVERRIDE_FORBIDDEN');
    expect(await deliveriesOf(orderId)).toEqual([]);

    await handOver(orderId, { bearer: owner, body }).expect(201);
    const override = await tenantPrisma().auditLog.findFirst({
      where: {
        tenant_id: tenant.tenantId,
        entity_id: orderId,
        source: 'customer_block_override',
      },
    });
    expect(override?.after).toMatchObject({
      override_reason: 'Paid this morning',
    });
  });

  it('WHEN somebody else pays the invoice THEN the delivery keeps both and waits under the payer', async () => {
    const buyerId = await collectiveCustomer();
    const { id: payerId } = await createCompanyPayer(
      tenantPrisma(),
      tenant.tenantId,
      'Bau',
    );
    const orderId = await confirmedOrder(
      buyerId,
      await stockedPart(),
      1,
      payerId,
    );

    await handOver(orderId).expect(201);

    const [delivery] = await deliveriesOf(orderId);
    expect(delivery.customer_id).toBe(buyerId);
    expect(delivery.recipient_customer_id).toBe(payerId);
    expect(await unbilledOf(payerId)).toEqual([
      expect.objectContaining({
        customer_name: 'Synthetic Bau GmbH',
        delivery_count: 1,
      }),
    ]);
    expect(await unbilledOf(buyerId)).toEqual([]);
  });

  it('WHEN the fiscal period is locked THEN the handover is refused and the stock is unchanged', async () => {
    const partId = await stockedPart();
    const orderId = await confirmedOrder(await collectiveCustomer(), partId, 2);
    // Two days ahead, so today is locked also when the test runs over midnight.
    await seedTenantLockDate(
      tenantPrisma(),
      tenant.tenantId,
      new Date(Date.now() + 2 * 86_400_000),
    );
    try {
      const res = await handOver(orderId).expect(422);
      expect(res.body.code).toBe('FISCAL_PERIOD_LOCKED');
    } finally {
      await seedTenantLockDate(tenantPrisma(), tenant.tenantId, null);
    }

    expect(await deliveriesOf(orderId)).toEqual([]);
    expect(await statusOf(orderId)).toBe('CONFIRMED');
    expect(await onHand(partId)).toBe(5);
  });

  it('WHEN a draft invoice exists THEN the handover is refused and the stock is unchanged (case 26)', async () => {
    const partId = await stockedPart();
    const orderId = await confirmedOrder(await collectiveCustomer(), partId, 2);
    await http('post', `/sales-orders/${orderId}/create-invoice`)
      .send({})
      .expect(201);

    const res = await handOver(orderId).expect(400);

    expect(res.body.code).toBe('SALES_ORDER_HAS_INVOICE');
    expect(await deliveriesOf(orderId)).toEqual([]);
    expect(await onHand(partId)).toBe(5);
  });

  it('WHEN the order changed since the page was loaded THEN nothing is handed over', async () => {
    const partId = await stockedPart();
    const orderId = await confirmedOrder(await collectiveCustomer(), partId, 1);

    const loaded = await http('get', `/sales-orders/${orderId}`).expect(200);
    await http('patch', `/sales-orders/${orderId}`)
      .send({ notes: 'Changed by someone else' })
      .expect(200);

    const res = await handOver(orderId, {
      body: { expectedUpdatedAt: loaded.body.updatedAt },
    }).expect(409);

    expect(res.body.code).toBe('SALES_ORDER_STALE');
    expect(await onHand(partId)).toBe(5);
  });

  it('WHEN too little is in stock THEN the full handover is refused and the partial one leaves a follow-up order', async () => {
    const partId = await stockedPart();
    const orderId = await confirmedOrder(await collectiveCustomer(), partId, 7);

    const short = await handOver(orderId).expect(409);
    expect(short.body.code).toBe('SALES_STOCK_INSUFFICIENT');
    expect(await statusOf(orderId)).toBe('CONFIRMED');
    expect(await onHand(partId)).toBe(5);

    await handOver(orderId, { body: { only_in_stock: true } }).expect(201);

    const [delivery] = await deliveriesOf(orderId);
    expect(delivery.lines.map((row) => Number(row.quantity))).toEqual([5]);
    expect(await onHand(partId)).toBe(0);
    const followUps = await tenantPrisma().salesOrder.findMany({
      where: { follow_up_of_id: orderId },
      include: { items: true },
    });
    expect(followUps).toHaveLength(1);
    expect(followUps[0].status).toBe('CONFIRMED');
    expect(followUps[0].items.map((row) => Number(row.quantity))).toEqual([2]);
  });

  it('WHEN the customer has no collective billing THEN the handover is refused', async () => {
    const { id: customerId } = await seedInvoiceReadyCustomer(
      tenantPrisma(),
      tenant.tenantId,
    );
    const orderId = await confirmedOrder(customerId, await stockedPart(), 1);

    const res = await handOver(orderId).expect(409);

    expect(res.body.code).toBe('SALES_ORDER_HANDOVER_NOT_POSSIBLE');
  });

  it('WHEN the platform flag is off THEN there is no handover and the normal invoice books the stock', async () => {
    const partId = await stockedPart();
    const orderId = await confirmedOrder(await collectiveCustomer(), partId, 2);
    await setFlag(false);

    const detail = await http('get', `/sales-orders/${orderId}`).expect(200);
    expect(detail.body.handover_offered).toBe(false);
    await handOver(orderId).expect(404);
    expect(await onHand(partId)).toBe(5);

    const draft = await http('post', `/sales-orders/${orderId}/create-invoice`)
      .send({})
      .expect(201);
    await http('put', `/sales/invoices/${draft.body.id}/finalize`).expect(200);
    expect(await onHand(partId)).toBe(3);
    expect(await statusOf(orderId)).toBe('INVOICED');
  });

  describe('return before billing (AUT-4534)', () => {
    interface DeliveryLine {
      id: string;
      quantity: string;
      returned_quantity: string;
      open_quantity: string;
      open_net: string;
      books_stock: boolean;
    }

    const FITTING = {
      description: 'Fitting',
      quantity: 0.5,
      unit_price: 90,
      tax_rate: 20,
    };

    const detailOf = async (orderId: string) =>
      (await http('get', `/sales-orders/${orderId}`).expect(200)).body;

    /** A handed over order over `quantity` of 5 stocked parts at cost 4.50, first line first. */
    const delivered = async (quantity: number, extraItems: object[] = []) => {
      const customerId = await collectiveCustomer();
      const partId = await stockedPart();
      const orderId = await confirmedOrder(
        customerId,
        partId,
        quantity,
        undefined,
        extraItems,
      );
      const { body } = await handOver(orderId).expect(201);
      const { delivery } = await detailOf(orderId);
      return {
        customerId,
        partId,
        orderId,
        deliveryNumber: body.delivery_number as string,
        lines: delivery.lines as DeliveryLine[],
      };
    };

    const giveBack = (
      orderId: string,
      body: object,
      {
        key = randomUUID(),
        bearer = token,
      }: { key?: string; bearer?: string } = {},
    ) =>
      http('post', `/sales-orders/${orderId}/delivery/returns`, bearer)
        .set('Idempotency-Key', key)
        .send({ reason: 'Falscher Filter', ...body });

    const returnsOf = (orderId: string) =>
      tenantPrisma().salesDeliveryReturn.findMany({
        where: { delivery_line: { delivery: { sales_order_id: orderId } } },
        include: { stock_bookings: true },
      });

    it('WHEN 2 of 4 filters come back one by one THEN stock, cost and open amount follow (case 27)', async () => {
      const { customerId, partId, orderId, deliveryNumber, lines } =
        await delivered(4);
      const body = {
        delivery_line_id: lines[0].id,
        quantity: 1,
        location_id: binId,
      };

      await giveBack(orderId, body).expect(201);
      const res = await giveBack(orderId, body).expect(201);

      expect(res.body).toMatchObject({
        delivery_number: deliveryNumber,
        lines: [
          {
            id: lines[0].id,
            quantity: '4',
            returned_quantity: '2',
            open_quantity: '2',
            open_net: '25.00',
            books_stock: true,
          },
        ],
        open_net: '25.00',
        open_gross: '30.00',
        return_offered: true,
      });
      expect(res.body.returns).toHaveLength(2);
      expect(res.body.returns[0]).toMatchObject({
        delivery_line_id: lines[0].id,
        quantity: '1',
        reason: 'Falscher Filter',
      });
      expect(
        (await issuesOf(partId)).map((row) => [
          Number(row.quantity),
          row.cost_basis?.toFixed(4),
          row.reference_id,
        ]),
      ).toEqual([
        [-4, '4.5000', deliveryNumber],
        [1, '4.5000', deliveryNumber],
        [1, '4.5000', deliveryNumber],
      ]);
      expect(await onHand(partId)).toBe(3);
      expect(await statusOf(orderId)).toBe('DELIVERED');
      expect(await unbilledOf(customerId)).toEqual([
        expect.objectContaining({ net: '25.00', gross: '30.00' }),
      ]);

      // The reason is free text and stays out of the audit log.
      const audit = await tenantPrisma().auditLog.findMany({
        where: { tenant_id: tenant.tenantId, entity_id: orderId },
      });
      expect(audit.map((row) => row.source)).toContain('sales_order_return');
      expect(JSON.stringify(audit)).not.toContain('Falscher Filter');
    });

    it('WHEN the average cost changed since THEN the part comes back at its original cost (case 4)', async () => {
      const { partId, orderId, deliveryNumber, lines } = await delivered(2);
      await runInTestSession(tenant, siteId, () =>
        app.get(LedgerService).recordTransactions([
          {
            itemId: partId,
            locationId: binId,
            quantity: 5,
            type: TransactionType.PURCHASE_RECEIPT,
            referenceId: `AUT4534-${randomUUID()}`,
            costBasis: 9.5,
          },
        ]),
      );

      await giveBack(orderId, {
        delivery_line_id: lines[0].id,
        quantity: 1,
        location_id: binId,
      }).expect(201);

      const [issue, back] = await issuesOf(partId);
      expect(Number(issue.quantity)).toBe(-2);
      expect(Number(back.quantity)).toBe(1);
      expect(back.cost_basis?.toFixed(4)).toBe('4.5000');
      expect(back.reference_id).toBe(deliveryNumber);
      expect(back.reversal_of_transaction_id).toBeNull();
      const [stored] = await returnsOf(orderId);
      expect(
        stored.stock_bookings.map((row) => row.inventory_transaction_id),
      ).toEqual([back.id]);
      const valuation =
        await tenantPrisma().inventoryValuation.findFirstOrThrow({
          where: { catalog_item_id: partId },
        });
      expect(valuation.average_unit_cost?.toFixed(4)).toBe('7.2778');
      expect(await onHand(partId)).toBe(9);
    });

    it('WHEN everything comes back THEN the order is cancelled and its delivery note still prints', async () => {
      const { customerId, partId, orderId, lines } = await delivered(2, [
        FITTING,
      ]);
      const [part, fitting] = lines;
      expect(fitting).toMatchObject({ books_stock: false, quantity: '0.5' });
      const lastKey = randomUUID();
      const last = { delivery_line_id: fitting.id, quantity: 0.5 };

      await giveBack(orderId, {
        delivery_line_id: part.id,
        quantity: 2,
        location_id: binId,
      }).expect(201);
      expect(await statusOf(orderId)).toBe('DELIVERED');
      const withBin = await giveBack(orderId, {
        ...last,
        location_id: binId,
      });
      expect(withBin.status).toBe(400);
      const res = await giveBack(orderId, last, { key: lastKey }).expect(201);

      expect(res.body).toMatchObject({
        open_net: '0.00',
        open_gross: '0.00',
        return_offered: false,
      });
      const order = await tenantPrisma().salesOrder.findFirstOrThrow({
        where: { id: orderId },
        select: { status: true, cancel_reason: true, cancelled_at: true },
      });
      expect(order).toEqual({
        status: 'CANCELLED',
        cancel_reason: 'vollständig zurückgegeben',
        cancelled_at: expect.any(Date),
      });
      expect(await unbilledOf(customerId)).toEqual([]);
      // Only the part has stock: out and back in.
      expect(
        (await issuesOf(partId)).map((row) => Number(row.quantity)),
      ).toEqual([-2, 2]);
      expect(
        (await returnsOf(orderId)).map((row) => row.stock_bookings.length),
      ).toEqual(expect.arrayContaining([1, 0]));
      await asBinary(
        http('get', `/sales-orders/${orderId}/document/delivery-note`),
      ).expect(200);

      // The lost answer of the last return is repeated: nothing is booked again.
      await giveBack(orderId, last, { key: lastKey }).expect(201);
      const refused = await giveBack(orderId, last).expect(409);
      expect(refused.body.code).toBe('SALES_DELIVERY_NOT_RETURNABLE');
      expect(await returnsOf(orderId)).toHaveLength(2);
    });

    it('WHEN the same key is sent twice or at once THEN the goods are booked once', async () => {
      const { partId, orderId, lines } = await delivered(3);
      const key = randomUUID();
      const body = {
        delivery_line_id: lines[0].id,
        quantity: 1,
        location_id: binId,
      };

      const parallel = await Promise.all([
        giveBack(orderId, body, { key }),
        giveBack(orderId, body, { key }),
      ]);
      const repeated = await giveBack(orderId, body, { key });

      expect([...parallel, repeated].map((res) => res.status)).toEqual([
        201, 201, 201,
      ]);
      expect(await returnsOf(orderId)).toHaveLength(1);
      expect(await onHand(partId)).toBe(3);

      const reused = await giveBack(
        orderId,
        { ...body, quantity: 2 },
        { key },
      ).expect(409);
      expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await onHand(partId)).toBe(3);
    });

    it('WHEN two people return the last piece at once THEN one of them is refused', async () => {
      const { partId, orderId, lines } = await delivered(1);
      const body = {
        delivery_line_id: lines[0].id,
        quantity: 1,
        location_id: binId,
      };

      const answers = await Promise.all([
        giveBack(orderId, body),
        giveBack(orderId, body),
      ]);

      expect(answers.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(await returnsOf(orderId)).toHaveLength(1);
      expect(await onHand(partId)).toBe(5);
    });

    it('WHEN more comes back than is open THEN the answer names the open quantity', async () => {
      const { partId, orderId, lines } = await delivered(2);

      const res = await giveBack(orderId, {
        delivery_line_id: lines[0].id,
        quantity: 3,
        location_id: binId,
      }).expect(409);

      expect(res.body).toMatchObject({
        code: 'SALES_DELIVERY_RETURN_EXCEEDED',
        params: { remaining: '2' },
      });
      expect(await returnsOf(orderId)).toEqual([]);
      expect(await onHand(partId)).toBe(3);
    });

    it('WHEN the bin is missing, inactive, a system bin or of another site THEN nothing is booked', async () => {
      const db = tenantPrisma();
      const { partId, orderId, lines } = await delivered(1);
      const newBin = async (data: object = {}, ofSite = siteId) => {
        const id = await createPickBin(
          db,
          tenant.tenantId,
          ofSite,
          `R-${randomUUID().slice(0, 8)}`,
        );
        await db.storageLocation.update({
          where: { id },
          data,
          select: { id: true },
        });
        return id;
      };
      const { legal_entity_id: legalEntityId } = await db.site.findFirstOrThrow(
        { where: { id: siteId }, select: { legal_entity_id: true } },
      );
      const code = `B${randomUUID().slice(0, 6)}`;
      const otherSite = await db.site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: legalEntityId,
          code,
          name: `Branch ${code}`,
          timezone: 'Europe/Vienna',
          holiday_country_iso: 'AT',
          is_active: true,
        },
      });
      const systemBin = await newBin({ is_system: true });
      const cases: [string | undefined, number, string | undefined][] = [
        [undefined, 400, 'SALES_DELIVERY_RETURN_LOCATION_REQUIRED'],
        [await newBin({ is_active: false }), 409, 'LOCATION_INACTIVE'],
        [systemBin, 404, undefined],
        [await newBin({}, otherSite.id), 404, undefined],
      ];

      for (const [locationId, status, errorCode] of cases) {
        const res = await giveBack(orderId, {
          delivery_line_id: lines[0].id,
          quantity: 1,
          location_id: locationId,
        });
        expect(res.status).toBe(status);
        if (errorCode) expect(res.body.code).toBe(errorCode);
      }

      expect(await returnsOf(orderId)).toEqual([]);
      expect(await onHand(partId)).toBe(4);
      expect(await statusOf(orderId)).toBe('DELIVERED');

      const bins = await http(
        'get',
        `/sales-orders/${orderId}/delivery/return-bins`,
      ).expect(200);
      const ids = (bins.body as { id: string }[]).map((row) => row.id);
      expect(ids).toContain(binId);
      expect(ids).not.toContain(systemBin);
    });

    it('WHEN setting and flag are switched off later THEN the return still works', async () => {
      const { customerId, partId, orderId, lines } = await delivered(2);
      await tenantPrisma().customer.update({
        where: { id: customerId },
        data: { counter_collective_billing: false },
        select: { id: true },
      });
      await setFlag(false);

      await giveBack(orderId, {
        delivery_line_id: lines[0].id,
        quantity: 1,
        location_id: binId,
      }).expect(201);

      expect(await onHand(partId)).toBe(4);
    });

    it('WHEN the fiscal period is locked THEN the return is refused', async () => {
      const { partId, orderId, lines } = await delivered(2);
      // Two days ahead, so today is locked also when the test runs over midnight.
      await seedTenantLockDate(
        tenantPrisma(),
        tenant.tenantId,
        new Date(Date.now() + 2 * 86_400_000),
      );
      try {
        const res = await giveBack(orderId, {
          delivery_line_id: lines[0].id,
          quantity: 1,
          location_id: binId,
        }).expect(422);
        expect(res.body.code).toBe('FISCAL_PERIOD_LOCKED');
      } finally {
        await seedTenantLockDate(tenantPrisma(), tenant.tenantId, null);
      }

      expect(await returnsOf(orderId)).toEqual([]);
      expect(await onHand(partId)).toBe(3);
    });

    it('WHEN accounting tries to return goods THEN it is forbidden', async () => {
      const { orderId, lines } = await delivered(1);
      const bearer = await createRoleBearer(
        app,
        prisma,
        tenant,
        siteId,
        TenantMemberRole.ACCOUNTING,
      );

      await giveBack(
        orderId,
        { delivery_line_id: lines[0].id, quantity: 1, location_id: binId },
        { bearer },
      ).expect(403);

      expect(await returnsOf(orderId)).toEqual([]);
    });

    it('WHEN a part came back THEN only the open amount counts for the credit limit', async () => {
      const { customerId, partId, orderId, lines } = await delivered(4);
      await giveBack(orderId, {
        delivery_line_id: lines[0].id,
        quantity: 1,
        location_id: binId,
      }).expect(201);
      const nextId = await draftOrder(customerId, partId, 1);
      await tenantPrisma().customer.update({
        where: { id: customerId },
        data: { credit_limit: 50 },
        select: { id: true },
      });

      const warned = await http('patch', `/sales-orders/${nextId}`)
        .send({ status: 'CONFIRMED' })
        .expect(409);

      expect(warned.body).toMatchObject({
        code: 'CUSTOMER_CREDIT_LIMIT_EXCEEDED',
        params: { limit: '50.00', used: '45.00', documentAmount: '15.00' },
      });
    });
  });
});
