import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { installInMemoryInvoicePdfStorage } from '../src/e2e-fullstack/in-memory-invoice-pdf-storage.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { installTypst } from '../src/pdf-typst/typst-pdf.spec.support.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { calendarDateInTimeZone } from '../src/sales/helpers/invoice-number.helpers.js';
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
import { lettersAndDigits, readPdfText } from './pdf-text-test-utils.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

/** A day of an earlier month; the 25th exists in every month. */
const monthsAgo = (months: number, day: number) => {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, day),
  );
};

const lastMonth = (day: number) => monthsAgo(1, day);

const monthOf = (date: Date) => date.toISOString().slice(0, 7);

/** What the cases read of a row of the overview. */
interface OverviewRow {
  recipient: { id: string };
  fingerprint: string;
  month_finished: boolean;
  problems: { code: string }[];
}

interface OrderLine {
  description: string;
  quantity: number;
  unit_price: number;
  line_discount_type?: string;
  line_discount_value?: number;
}

/** The three deliveries of the spec: 50.00, 144.00 and 120.00 net. */
const FILTERS = { description: 'Oil filter', quantity: 4, unit_price: 12.5 };
const DISCS = {
  description: 'Brake disc',
  quantity: 2,
  unit_price: 80,
  line_discount_type: 'PERCENTAGE',
  line_discount_value: 10,
};
const BATTERY = { description: 'Battery', quantity: 1, unit_price: 120 };

/** AUT-4537: one monthly invoice over the delivery notes of counter sales. */
describe('Collective invoice of counter sales (AUT-4537, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let legalEntityId: string;
  let userId: string;
  let binId: string;
  let month: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const http = (
    method: 'get' | 'post' | 'patch',
    path: string,
    bearer = token,
  ) =>
    request(app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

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

  const stockedPart = () =>
    createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger: app.get(LedgerService),
      inSession: (fn) => runInTestSession(tenant, siteId, fn),
      binId,
      skuPrefix: 'AUT4537',
    });

  /** Hands one stocked part over; with a day the delivery moves to that day of last month. */
  const deliver = async (customerId: string, line: OrderLine, day?: number) => {
    const partId = await stockedPart();
    const created = await http('post', '/sales-orders')
      .send({
        customer_id: customerId,
        items: [{ ...line, catalog_item_id: partId, tax_rate: 20 }],
      })
      .expect(201);
    const orderId = created.body.id as string;
    await http('patch', `/sales-orders/${orderId}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    const { body } = await http('post', `/sales-orders/${orderId}/hand-over`)
      .set('Idempotency-Key', randomUUID())
      .send({})
      .expect(201);
    if (day !== undefined) {
      await tenantPrisma().salesDelivery.update({
        where: { id: body.id },
        data: { delivery_date: lastMonth(day) },
        select: { id: true },
      });
    }
    return {
      orderId,
      partId,
      deliveryId: body.id as string,
      handoverMonth: (body.delivery_date as string).slice(0, 7),
    };
  };

  const giveBack = async (orderId: string, quantity: number) => {
    const detail = await http('get', `/sales-orders/${orderId}`).expect(200);
    return http('post', `/sales-orders/${orderId}/delivery/returns`)
      .set('Idempotency-Key', randomUUID())
      .send({
        delivery_line_id: detail.body.delivery.lines[0].id,
        quantity,
        reason: 'Falsches Teil',
        location_id: binId,
      });
  };

  const giveBackOne = async (orderId: string) => {
    expect((await giveBack(orderId, 1)).status).toBe(201);
  };

  /** Rows as a handover writes them, for cases where the handover itself is not the point. */
  const insertDeliveries = async (params: {
    customerId: string;
    site: string;
    deliveries: number;
    linesEach: number;
    date?: Date;
  }) => {
    const { customerId, site, deliveries, linesEach } = params;
    const { date = lastMonth(10) } = params;
    const db = tenantPrisma();
    const tenant_id = tenant.tenantId;
    const tag = randomUUID().slice(0, 8);
    const rows = Array.from({ length: deliveries }, (_, index) => ({
      orderId: randomUUID(),
      deliveryId: randomUUID(),
      number: `${tag}-${String(index).padStart(4, '0')}`,
      lines: Array.from({ length: linesEach }, (_unused, position) => ({
        itemId: randomUUID(),
        position,
      })),
    }));
    const priced = {
      description: 'Screw set',
      quantity: 2,
      unit_price: 1.5,
      tax_rate: 20,
    };
    await db.salesOrder.createMany({
      data: rows.map((row) => ({
        id: row.orderId,
        tenant_id,
        site_id: site,
        order_number: `SO-${row.number}`,
        customer_id: customerId,
        status: 'DELIVERED' as const,
        total_amount: 3 * linesEach,
      })),
    });
    await db.salesOrderItem.createMany({
      data: rows.flatMap((row) =>
        row.lines.map(({ itemId, position }) => ({
          ...priced,
          id: itemId,
          tenant_id,
          sales_order_id: row.orderId,
          position,
          total: 3,
        })),
      ),
    });
    await db.salesDelivery.createMany({
      data: rows.map((row) => ({
        id: row.deliveryId,
        tenant_id,
        legal_entity_id: legalEntityId,
        site_id: site,
        sales_order_id: row.orderId,
        customer_id: customerId,
        recipient_customer_id: customerId,
        delivery_number: `LS-${row.number}`,
        delivery_date: date,
        delivered_at: date,
        delivered_by_user_id: userId,
        idempotency_key: row.deliveryId,
      })),
    });
    await db.salesDeliveryLine.createMany({
      data: rows.flatMap((row) =>
        row.lines.map(({ itemId, position }) => ({
          ...priced,
          tenant_id,
          delivery_id: row.deliveryId,
          sales_order_item_id: itemId,
          position,
          net_amount: 3,
        })),
      ),
    });
    return rows;
  };

  const preview = (customerId: string, site = siteId, bearer = token) =>
    http(
      'get',
      `/sales/collective-invoices/preview?recipientCustomerId=${customerId}&siteId=${site}&month=${month}`,
      bearer,
    );

  const overview = (inMonth: string, page = 1) =>
    http(
      'get',
      `/sales/collective-invoices/overview?legalEntityId=${legalEntityId}&month=${inMonth}&page=${page}`,
    );

  /** The rows of these recipients, in their order, from all pages: other cases leave rows in the tenant. */
  const overviewRowsOf = async (customerIds: string[], inMonth = month) => {
    const rows: OverviewRow[] = [];
    let pageCount = 1;
    for (let page = 1; page <= pageCount; page += 1) {
      const { body } = await overview(inMonth, page).expect(200);
      rows.push(...(body.rows as OverviewRow[]));
      pageCount = body.page_count as number;
    }
    return customerIds.flatMap((id) =>
      rows.filter((row) => row.recipient.id === id),
    );
  };

  /** The only part of the preview. */
  const partOf = async (customerId: string, site = siteId) => {
    const { body } = await preview(customerId, site).expect(200);
    expect(body.parts).toHaveLength(1);
    return body.parts[0];
  };

  const issue = (
    customerId: string,
    fingerprint: string,
    {
      key = randomUUID(),
      bearer = token,
      site = siteId,
      inMonth = month,
      body = {},
    }: {
      key?: string;
      bearer?: string;
      site?: string;
      inMonth?: string;
      body?: object;
    } = {},
  ) =>
    http('post', '/sales/collective-invoices', bearer)
      .set('Idempotency-Key', key)
      .send({
        recipientCustomerId: customerId,
        siteId: site,
        month: inMonth,
        fingerprint,
        ...body,
      });

  const statusesOf = async (orderIds: string[]) =>
    (
      await tenantPrisma().salesOrder.findMany({
        where: { id: { in: orderIds } },
        select: { status: true },
      })
    ).map((row) => row.status);

  const invoicesOf = (customerId: string) =>
    tenantPrisma().invoice.findMany({
      where: { customer_id: customerId },
      include: {
        items: { orderBy: { position: 'asc' } },
        delivery_lines: true,
      },
    });

  /** The text of the PDF made from the stored invoice, letters and digits only. */
  const pdfTextOf = async (invoiceId: string) => {
    await http('post', `/invoices/${invoiceId}/pdf`).expect(201);
    const res = await http('get', `/invoices/${invoiceId}/pdf`)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200)
      .expect('Content-Type', /application\/pdf/);
    return lettersAndDigits((await readPdfText(res.body as Buffer)).text);
  };

  const countedNumbers = async () =>
    (await tenantPrisma().invoiceSequence.findMany()).reduce(
      (sum, row) => sum + row.current,
      0,
    );

  const bearerOf = (role: TenantMemberRole) =>
    createRoleBearer(app, prisma, tenant, siteId, role);

  beforeAll(async () => {
    installTypst();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    installInMemoryInvoicePdfStorage(app);
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut4537');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    const db = tenantPrisma();
    const { entity } = await seedReadySellerAndAccountingProfile(
      db,
      tenant.tenantId,
    );
    legalEntityId = entity.id;
    const user = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    userId = user.id;
    binId = await createPickBin(db, tenant.tenantId, siteId, 'W-4537');
    await prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { counter_collective_billing_enabled: true },
      select: { id: true },
    });
  });

  beforeEach(() => {
    month = monthOf(lastMonth(10));
  });

  afterAll(async () => {
    // They point at credit notes, which the teardown deletes.
    await tenantPrisma().creditNoteRequest.deleteMany();
    await teardownTestSuite(app, prisma, tenant);
  });

  it('WHEN three deliveries are billed THEN one invoice holds them and no stock moves (case 3)', async () => {
    const customerId = await collectiveCustomer();
    const deliveries = [
      await deliver(customerId, FILTERS, 3),
      await deliver(customerId, DISCS, 10),
      await deliver(customerId, BATTERY, 25),
    ];
    const orderIds = deliveries.map((row) => row.orderId);
    const stockState = async () => ({
      bookings: await tenantPrisma().inventoryTransaction.count(),
      onHand: await tenantPrisma().inventoryStock.aggregate({
        _sum: { quantity_on_hand: true },
      }),
    });

    const part = await partOf(customerId);
    expect(part).toMatchObject({
      delivery_count: 3,
      line_count: 3,
      total_net: '314.00',
      total_tax: '62.80',
      total_gross: '376.80',
      vat: [{ rate: '20.00', net: '314.00', tax: '62.80' }],
      blocked_customers: [],
      problems: [],
    });
    expect(
      part.deliveries.map((row: { id: string; net: string }) => [
        row.id,
        row.net,
      ]),
    ).toEqual([
      [deliveries[0].deliveryId, '50.00'],
      [deliveries[1].deliveryId, '144.00'],
      [deliveries[2].deliveryId, '120.00'],
    ]);

    const before = await stockState();
    const res = await issue(customerId, part.fingerprint).expect(201);

    expect(res.body).toMatchObject({
      invoice_number: expect.stringMatching(/^RE-\d{4}-\d{4}$/),
      total_gross: '376.80',
    });
    expect(await stockState()).toEqual(before);
    expect(await statusesOf(orderIds)).toEqual([
      'INVOICED',
      'INVOICED',
      'INVOICED',
    ]);
    const [invoice, ...others] = await invoicesOf(customerId);
    expect(others).toEqual([]);
    expect(invoice).toMatchObject({
      id: res.body.id,
      origin: 'COLLECTIVE_COUNTER',
      status: 'FINALIZED',
      sales_order_id: null,
      workshop_order_id: null,
      site_id: siteId,
    });
    expect(invoice.date.toISOString().slice(0, 10)).toBe(res.body.date);
    expect(invoice.date.toISOString().slice(0, 10)).toBe(
      calendarDateInTimeZone(invoice.createdAt, 'Europe/Vienna'),
    );
    expect(invoice.total_net.toFixed(2)).toBe('314.00');
    expect(
      invoice.items.map((item) => [item.catalog_item_id, item.position]),
    ).toEqual(deliveries.map((row, index) => [row.partId, index]));
    expect(invoice.delivery_lines).toHaveLength(3);

    // The order points to its invoice, and nothing is left to bill.
    const order = await http('get', `/sales-orders/${orderIds[0]}`).expect(200);
    expect(order.body.delivery.invoice).toEqual({
      id: res.body.id,
      invoice_number: res.body.invoice_number,
    });
    const left = await preview(customerId).expect(200);
    expect(left.body.parts).toEqual([]);

    const pdfText = await pdfTextOf(invoice.id);
    for (const { delivery_number } of part.deliveries) {
      expect(pdfText).toContain(lettersAndDigits(delivery_number));
    }
  });

  it('WHEN a billed delivery line is linked again THEN the database refuses it until a credit note releases it', async () => {
    const customerId = await collectiveCustomer();
    const { orderId } = await deliver(customerId, FILTERS, 3);
    const { fingerprint } = await partOf(customerId);
    await issue(customerId, fingerprint).expect(201);
    const [invoice] = await invoicesOf(customerId);
    const [link] = invoice.delivery_lines;
    const db = tenantPrisma();
    const owner = { tenant_id: tenant.tenantId, invoice_id: invoice.id };
    const secondItem = await db.invoiceItem.create({
      data: {
        ...owner,
        description: 'Oil filter',
        quantity: 4,
        unit_price: 12.5,
        tax_rate: 20,
      },
      select: { id: true },
    });
    const linkAgain = () =>
      db.invoiceDeliveryLine.create({
        data: {
          ...owner,
          invoice_item_id: secondItem.id,
          delivery_line_id: link.delivery_line_id,
          quantity: link.quantity,
          net_amount: link.net_amount,
        },
        select: { delivery_line_id: true },
      });

    await expect(linkAgain()).rejects.toMatchObject({ code: 'P2002' });

    const creditNote = await db.creditNote.create({
      data: {
        tenant_id: tenant.tenantId,
        original_invoice_id: invoice.id,
        site_id: siteId,
        legal_entity_id: legalEntityId,
        date: invoice.date,
        reason: 'Billing error',
      },
      select: { id: true },
    });
    await db.invoiceDeliveryLine.update({
      where: { id: link.id },
      data: { released_by_credit_note_id: creditNote.id },
      select: { id: true },
    });
    expect(await linkAgain()).toEqual({
      delivery_line_id: link.delivery_line_id,
    });

    // A collective invoice names its sources in the links only.
    await expect(
      db.invoice.update({
        where: { id: invoice.id },
        data: { sales_order_id: orderId },
        select: { id: true },
      }),
    ).rejects.toThrow(/invoices_collective_origin_no_source_check/);
  });

  it('WHEN one brake disc came back THEN only the other one is billed (case 4)', async () => {
    const customerId = await collectiveCustomer();
    await deliver(customerId, FILTERS, 3);
    const discs = await deliver(customerId, DISCS, 10);
    await deliver(customerId, BATTERY, 25);
    await giveBackOne(discs.orderId);

    const part = await partOf(customerId);
    expect(part).toMatchObject({
      total_net: '242.00',
      total_tax: '48.40',
      total_gross: '290.40',
    });
    await issue(customerId, part.fingerprint).expect(201);

    const [invoice] = await invoicesOf(customerId);
    expect(invoice.total_gross.toFixed(2)).toBe('290.40');
    expect(Number(invoice.items[1].quantity)).toBe(1);
  });

  it('WHEN two people issue at once THEN there is one invoice and one number (case 9)', async () => {
    const customerId = await collectiveCustomer();
    await deliver(customerId, FILTERS, 3);
    const { fingerprint } = await partOf(customerId);
    const numbers = await countedNumbers();

    const answers = await Promise.all([
      issue(customerId, fingerprint),
      issue(customerId, fingerprint),
    ]);

    expect(answers.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(answers.find((res) => res.status === 409)?.body.code).toBe(
      'COLLECTIVE_PREVIEW_STALE',
    );
    expect(await invoicesOf(customerId)).toHaveLength(1);
    expect(await countedNumbers()).toBe(numbers + 1);
  });

  it('WHEN goods, deliveries or the recipient change after the preview THEN nothing is issued (cases 10 and 12)', async () => {
    const customerId = await collectiveCustomer();
    const discs = await deliver(customerId, DISCS, 10);
    const refusedAfter = async (change: () => Promise<unknown>) => {
      const { fingerprint } = await partOf(customerId);
      const numbers = await countedNumbers();
      await change();
      const res = await issue(customerId, fingerprint).expect(409);
      expect(res.body.code).toBe('COLLECTIVE_PREVIEW_STALE');
      expect(await invoicesOf(customerId)).toEqual([]);
      expect(await statusesOf([discs.orderId])).toEqual(['DELIVERED']);
      expect(await countedNumbers()).toBe(numbers);
    };

    await refusedAfter(() => giveBackOne(discs.orderId));
    await refusedAfter(() => deliver(customerId, FILTERS, 3));
    await refusedAfter(() =>
      tenantPrisma().customer.update({
        where: { id: customerId },
        data: { address_street: 'Neue Gasse 7' },
        select: { id: true },
      }),
    );
  });

  it('WHEN the same key is sent again THEN the answer is the same invoice (case 11)', async () => {
    const customerId = await collectiveCustomer();
    await deliver(customerId, FILTERS, 3);
    const { fingerprint } = await partOf(customerId);
    const key = randomUUID();

    const [first, second] = await Promise.all([
      issue(customerId, fingerprint, { key }),
      issue(customerId, fingerprint, { key }),
    ]);
    const repeated = await issue(customerId, fingerprint, { key });

    expect([first.status, second.status, repeated.status]).toEqual([
      201, 201, 201,
    ]);
    expect(second.body).toEqual(first.body);
    expect(repeated.body).toEqual(first.body);
    expect(await invoicesOf(customerId)).toHaveLength(1);

    const other = await issue(customerId, 'a'.repeat(64), { key }).expect(409);
    expect(other.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('WHEN goods are fetched after the first invoice THEN the next invoice holds only them (case 12)', async () => {
    const customerId = await collectiveCustomer();
    await deliver(customerId, FILTERS, 3);
    await deliver(customerId, DISCS, 10);
    const first = await partOf(customerId);
    expect(first).toMatchObject({
      total_net: '194.00',
      total_tax: '38.80',
      total_gross: '232.80',
    });
    await issue(customerId, first.fingerprint).expect(201);

    const battery = await deliver(customerId, BATTERY, 25);
    const second = await partOf(customerId);
    expect(second).toMatchObject({
      delivery_count: 1,
      total_net: '120.00',
      total_tax: '24.00',
      total_gross: '144.00',
    });
    expect(second.deliveries[0].id).toBe(battery.deliveryId);
    await issue(customerId, second.fingerprint).expect(201);
    expect(await invoicesOf(customerId)).toHaveLength(2);
  });

  it('WHEN the month-end page bills the running month THEN only later goods are left (case 12, AUT-4540)', async () => {
    const customerId = await collectiveCustomer();
    const { handoverMonth } = await deliver(customerId, FILTERS);
    await deliver(customerId, DISCS);
    const [first, ...others] = await overviewRowsOf(
      [customerId],
      handoverMonth,
    );
    expect(others).toEqual([]);
    expect(first).toMatchObject({
      delivery_count: 2,
      total_net: '194.00',
      total_tax: '38.80',
      total_gross: '232.80',
      month_finished: false,
      problems: [],
    });
    await issue(customerId, first.fingerprint, {
      inMonth: handoverMonth,
    }).expect(201);

    await deliver(customerId, BATTERY);
    expect(await overviewRowsOf([customerId], handoverMonth)).toEqual([
      expect.objectContaining({
        delivery_count: 1,
        total_net: '120.00',
        total_tax: '24.00',
        total_gross: '144.00',
      }),
    ]);
  });

  it('WHEN one of three customers has no address THEN the other two are billed and it takes no number (case 23, AUT-4540)', async () => {
    const customerIds = [
      await collectiveCustomer(),
      await collectiveCustomer(),
      await collectiveCustomer(),
    ];
    const orderIds: string[] = [];
    for (const customerId of customerIds) {
      orderIds.push((await deliver(customerId, FILTERS, 3)).orderId);
    }
    await tenantPrisma().customer.update({
      where: { id: customerIds[1] },
      data: { address_street: null },
      select: { id: true },
    });

    const rows = await overviewRowsOf(customerIds);
    expect(rows.map((row) => row.problems.map(({ code }) => code))).toEqual([
      [],
      ['CUSTOMER_IDENTITY_INCOMPLETE'],
      [],
    ]);

    const numbers = await countedNumbers();
    const answers: { status: number; code?: string }[] = [];
    for (const { recipient, fingerprint } of rows) {
      const res = await issue(recipient.id, fingerprint);
      answers.push({ status: res.status, code: res.body.code });
    }

    expect(answers).toEqual([
      { status: 201, code: undefined },
      { status: 422, code: 'CUSTOMER_IDENTITY_INCOMPLETE' },
      { status: 201, code: undefined },
    ]);
    expect(await countedNumbers()).toBe(numbers + 2);
    expect(await invoicesOf(customerIds[1])).toEqual([]);
    expect(await statusesOf([orderIds[1]])).toEqual(['DELIVERED']);
  });

  it('WHEN the goods were fetched at two sites THEN each site has its own invoice (case 15)', async () => {
    const customerId = await collectiveCustomer();
    const db = tenantPrisma();
    const { id: secondSiteId } = await db.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntityId,
        code: `G-${randomUUID().slice(0, 6)}`,
        name: 'Graz',
      },
    });
    await db.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: userId,
        site_id: secondSiteId,
        is_active: true,
      },
    });
    await deliver(customerId, FILTERS, 3);
    await insertDeliveries({
      customerId,
      site: secondSiteId,
      deliveries: 1,
      linesEach: 1,
    });

    const main = await partOf(customerId);
    const second = await partOf(customerId, secondSiteId);
    expect([main.total_net, second.total_net]).toEqual(['50.00', '3.00']);

    // Accounting works at the main site only.
    const accounting = await bearerOf(TenantMemberRole.ACCOUNTING);
    await preview(customerId, secondSiteId, accounting).expect(404);
    await issue(customerId, second.fingerprint, {
      site: secondSiteId,
      bearer: accounting,
    }).expect(404);

    await issue(customerId, main.fingerprint).expect(201);
    await issue(customerId, second.fingerprint, {
      site: secondSiteId,
    }).expect(201);
    const invoices = await invoicesOf(customerId);
    expect(new Set(invoices.map((row) => row.site_id))).toEqual(
      new Set([siteId, secondSiteId]),
    );
  });

  it('WHEN sales or workshop users ask THEN both endpoints refuse them', async () => {
    const customerId = await collectiveCustomer();
    await deliver(customerId, FILTERS, 3);
    const { fingerprint } = await partOf(customerId);

    for (const role of [TenantMemberRole.SALES, TenantMemberRole.TECH]) {
      const bearer = await bearerOf(role);
      await preview(customerId, siteId, bearer).expect(403);
      await issue(customerId, fingerprint, { bearer }).expect(403);
    }
    for (const role of [
      TenantMemberRole.OWNER,
      TenantMemberRole.ADMIN,
      TenantMemberRole.ACCOUNTING,
    ]) {
      await preview(customerId, siteId, await bearerOf(role)).expect(200);
    }
    await issue(customerId, fingerprint, {
      bearer: await bearerOf(TenantMemberRole.ACCOUNTING),
    }).expect(201);
  });

  it('WHEN the customer is blocked THEN only an owner with a reason can issue', async () => {
    const customerId = await collectiveCustomer();
    await deliver(customerId, FILTERS, 3);
    await tenantPrisma().customer.update({
      where: { id: customerId },
      data: { block_level: 'INVOICING', block_reason: 'Zahlungsverzug' },
      select: { id: true },
    });
    const part = await partOf(customerId);
    expect(part.blocked_customers).toEqual([
      expect.objectContaining({
        id: customerId,
        block_level: 'INVOICING',
        block_reason: 'Zahlungsverzug',
      }),
    ]);
    const body = {
      overrideCustomerBlock: true,
      blockOverrideReason: 'Paid this morning',
    };
    const accounting = await bearerOf(TenantMemberRole.ACCOUNTING);
    const owner = await bearerOf(TenantMemberRole.OWNER);

    const blocked = await issue(customerId, part.fingerprint, {
      bearer: accounting,
    }).expect(400);
    expect(blocked.body.code).toBe('CUSTOMER_BLOCKED_INVOICING');
    const forbidden = await issue(customerId, part.fingerprint, {
      bearer: accounting,
      body,
    }).expect(403);
    expect(forbidden.body.code).toBe('CUSTOMER_BLOCK_OVERRIDE_FORBIDDEN');
    expect(await invoicesOf(customerId)).toEqual([]);

    await issue(customerId, part.fingerprint, { bearer: owner, body }).expect(
      201,
    );
  });

  it('WHEN the invoice is issued THEN a payment can be recorded on it', async () => {
    const customerId = await collectiveCustomer();
    await deliver(customerId, FILTERS, 3);
    const { fingerprint } = await partOf(customerId);
    const { body } = await issue(customerId, fingerprint).expect(201);

    await http('post', `/invoices/${body.id}/transfer-payments`)
      .send({
        amount: '60.00',
        bookingDate: calendarDateInTimeZone(new Date(), 'Europe/Vienna'),
        reference: 'Sammelrechnung',
        idempotencyKey: randomUUID(),
      })
      .expect(201);

    const payments = await tenantPrisma().payment.findMany({
      where: { invoice_id: body.id },
    });
    expect(payments.map((row) => row.amount.toFixed(2))).toEqual(['60.00']);
  });

  describe('credit notes on a collective invoice (AUT-4541)', () => {
    const FREE = {
      description: 'Sticker',
      quantity: 1,
      unit_price: 5,
      line_discount_type: 'PERCENTAGE',
      line_discount_value: 100,
    };

    interface IssuedInvoice {
      id: string;
      date: string;
      total_gross: string;
    }

    interface IssuedCredit {
      id: string;
      version: number;
      creditNumber: string;
      totalNet: string;
      totalTax: string;
      totalGross: string;
    }

    type Delivered = Awaited<ReturnType<typeof deliver>>;
    type Cause = { billingError: true } | { part: string; quantity: number };

    /** Different articles per line, because stock receipts are stored per article. */
    const deliverAll = async (customerId: string) => [
      await deliver(customerId, FILTERS, 3),
      await deliver(customerId, DISCS, 10),
      await deliver(customerId, BATTERY, 25),
    ];

    const bill = async (customerId: string) => {
      const { fingerprint } = await partOf(customerId);
      const { body } = await issue(customerId, fingerprint).expect(201);
      return body as IssuedInvoice;
    };

    const draftCredit = async (invoice: IssuedInvoice, cause: Cause) => {
      const common = { date: invoice.date, reason: 'Fehler in der Rechnung' };
      let body: object = { ...common, mode: 'FULL', billingError: true };
      if ('part' in cause) {
        const item = await tenantPrisma().invoiceItem.findFirstOrThrow({
          where: { invoice_id: invoice.id, catalog_item_id: cause.part },
          select: { id: true },
        });
        const quantity = cause.quantity.toFixed(3);
        body = {
          ...common,
          mode: 'PARTIAL',
          billingError: false,
          lines: [{ originalItemId: item.id, quantity }],
        };
      }
      const res = await http('post', `/invoices/${invoice.id}/credit-notes`)
        .send(body)
        .expect(201);
      return res.body as { id: string; version: number };
    };

    const finalize = (
      draft: { id: string; version: number },
      idempotencyKey: string = randomUUID(),
    ) =>
      http('post', `/credit-notes/${draft.id}/finalize`).send({
        expectedVersion: draft.version,
        idempotencyKey,
      });

    const credit = async (invoice: IssuedInvoice, cause: Cause) => {
      const { body } = await finalize(await draftCredit(invoice, cause)).expect(
        201,
      );
      return body as IssuedCredit;
    };

    const reverse = (note: IssuedCredit) =>
      http('post', `/credit-notes/${note.id}/reversal`).send({
        expectedVersion: note.version,
      });

    /** The page shows the reason, the request is refused with the same one, and nothing changes. */
    const expectReversalRefused = async (
      note: IssuedCredit,
      code: string,
      deliveries: Delivered[],
    ) => {
      const before = await linksOf(deliveries);
      const statuses = await orderStatuses(deliveries);
      const state = await http(
        'get',
        `/credit-notes/${note.id}/reversal`,
      ).expect(200);
      expect(state.body.blockedCode).toBe(code);
      const refused = await reverse(note).expect(409);
      expect(refused.body.code).toBe(code);
      expect(await linksOf(deliveries)).toEqual(before);
      expect(await orderStatuses(deliveries)).toEqual(statuses);
      await assertBilledOnce(deliveries);
    };

    const receive = (note: IssuedCredit, partId: string, quantity: number) =>
      http('post', `/inventory/${partId}/receive`).send({
        locationId: binId,
        quantity,
        creditNoteId: note.id,
      });

    /** In the order of the deliveries. */
    const orderStatuses = async (deliveries: Delivered[]) => {
      const orders = await tenantPrisma().salesOrder.findMany({
        where: { id: { in: deliveries.map((row) => row.orderId) } },
        select: { id: true, status: true },
      });
      return deliveries.map(
        ({ orderId }) => orders.find((row) => row.id === orderId)?.status,
      );
    };

    const linksOf = (deliveries: Delivered[]) =>
      tenantPrisma().invoiceDeliveryLine.findMany({
        where: {
          delivery_line: {
            delivery_id: { in: deliveries.map((row) => row.deliveryId) },
          },
        },
        select: {
          id: true,
          invoice_id: true,
          released_by_credit_note_id: true,
        },
        orderBy: { id: 'asc' },
      });

    const loadRawLines = (deliveries: Delivered[]) =>
      tenantPrisma().salesDeliveryLine.findMany({
        where: { delivery_id: { in: deliveries.map((row) => row.deliveryId) } },
        select: {
          id: true,
          catalog_item_id: true,
          quantity: true,
          net_amount: true,
          returns: { select: { quantity: true } },
          delivery: { select: { sales_order: { select: { status: true } } } },
          invoice_links: {
            select: {
              quantity: true,
              released_by_credit_note_id: true,
              invoice_item: {
                select: {
                  credit_note_items: {
                    select: {
                      quantity: true,
                      credit_note: {
                        select: {
                          status: true,
                          credit_number: true,
                          billing_error: true,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

    type RawLine = Awaited<ReturnType<typeof loadRawLines>>[number];

    const pieces = (rows: { quantity: unknown }[]) =>
      rows.reduce((sum, row) => sum + Number(row.quantity), 0);

    const receivedOf = async (line: RawLine, numbers: string[]) =>
      pieces(
        await tenantPrisma().inventoryTransaction.findMany({
          where: {
            item_id: line.catalog_item_id ?? undefined,
            type: 'PURCHASE_RECEIPT',
            reference_id: { in: numbers },
          },
          select: { quantity: true },
        }),
      );

    /** The same goods are never on two valid invoices; counted from the rows, not with the code under test. */
    const assertBilledOnce = async (deliveries: Delivered[]) => {
      for (const line of await loadRawLines(deliveries)) {
        const credits = line.invoice_links.flatMap(
          (link) => link.invoice_item.credit_note_items,
        );
        const valid = credits.filter(
          (row) => row.credit_note.status === 'FINALIZED',
        );
        const goods = credits.filter((row) => !row.credit_note.billing_error);
        const kept = pieces([line]) - pieces(line.returns);
        const received = await receivedOf(
          line,
          goods.flatMap((row) => row.credit_note.credit_number ?? []),
        );
        const active = line.invoice_links.filter(
          (link) => link.released_by_credit_note_id === null,
        );
        const open = kept - pieces(goods.filter((row) => valid.includes(row)));
        const { status } = line.delivery.sales_order;

        if (Number(line.net_amount) > 0) {
          expect(
            pieces(line.invoice_links) - pieces(valid),
          ).toBeLessThanOrEqual(kept - received);
        }
        expect(active.length).toBeLessThanOrEqual(1);
        if (status !== 'CANCELLED') {
          expect({ line: line.id, billable: status === 'DELIVERED' }).toEqual({
            line: line.id,
            billable: open > 0 && active.length === 0,
          });
        }
      }
    };

    /** The outstanding amounts of the customer's open invoices. */
    const openItems = async (customerId: string) => {
      const { body } = await http(
        'get',
        `/finance/receivables?customerId=${customerId}&limit=100`,
      ).expect(200);
      return (body.data as { outstanding: string }[]).map(
        (row) => row.outstanding,
      );
    };

    it('WHEN the battery came back and the rest was wrong THEN only the rest is billed again (cases 5, 24 and 28)', async () => {
      const customerId = await collectiveCustomer();
      const deliveries = await deliverAll(customerId);
      const [filters, , battery] = deliveries;
      const invoice = await bill(customerId);
      await assertBilledOnce(deliveries);
      expect(await openItems(customerId)).toEqual(['376.80']);

      const returned = await credit(invoice, {
        part: battery.partId,
        quantity: 1,
      });
      expect(returned.totalGross).toBe('144.00');
      const nothingOpen = await preview(customerId).expect(200);
      expect(nothingOpen.body.parts).toEqual([]);
      expect(await openItems(customerId)).toEqual(['232.80']);
      await assertBilledOnce(deliveries);

      const rest = await credit(invoice, { billingError: true });
      expect(rest).toMatchObject({
        totalNet: '194.00',
        totalTax: '38.80',
        totalGross: '232.80',
      });
      expect(await orderStatuses(deliveries)).toEqual([
        'DELIVERED',
        'DELIVERED',
        'INVOICED',
      ]);
      expect(await openItems(customerId)).toEqual([]);
      await assertBilledOnce(deliveries);

      const refused = await receive(rest, filters.partId, 4).expect(409);
      expect(refused.body.code).toBe('CREDIT_NOTE_GOODS_STAY_WITH_CUSTOMER');
      await expectReversalRefused(
        returned,
        'CREDIT_NOTE_REVERSAL_BILLING_ERROR_EXISTS',
        deliveries,
      );

      expect(await partOf(customerId)).toMatchObject({
        delivery_count: 2,
        total_gross: '232.80',
      });
      await reverse(rest).expect(201);
      expect(await openItems(customerId)).toEqual(['232.80']);
      await assertBilledOnce(deliveries);
    });

    it('WHEN the recipient was wrong THEN another customer gets the same deliveries on a new invoice (case 19)', async () => {
      const customerId = await collectiveCustomer();
      const recipientId = await collectiveCustomer();
      const deliveries = await deliverAll(customerId);
      const invoice = await bill(customerId);
      const bookings = () =>
        tenantPrisma().inventoryTransaction.count({
          where: { item_id: { in: deliveries.map((row) => row.partId) } },
        });
      const before = await bookings();
      const changeRecipient = (creditNoteId: string, id: string) =>
        http('post', '/sales/collective-invoices/recipient').send({
          creditNoteId,
          recipientCustomerId: id,
        });

      const note = await credit(invoice, { billingError: true });
      expect(note.totalGross).toBe('376.80');
      expect(await orderStatuses(deliveries)).toEqual([
        'DELIVERED',
        'DELIVERED',
        'DELIVERED',
      ]);
      await assertBilledOnce(deliveries);

      const unknown = await changeRecipient(note.id, randomUUID()).expect(400);
      expect(unknown.body.code).toBe('CUSTOMER_BILL_TO_NOT_FOUND');
      await changeRecipient(note.id, recipientId).expect(204);

      const { body } = await http('get', `/credit-notes/${note.id}`).expect(
        200,
      );
      expect(body.releasedDeliveries).toEqual(
        deliveries.map(({ deliveryId }) =>
          expect.objectContaining({
            id: deliveryId,
            billable: true,
            recipient: expect.objectContaining({ id: recipientId }),
          }),
        ),
      );
      const orders = await tenantPrisma().salesOrder.findMany({
        where: { id: { in: deliveries.map((row) => row.orderId) } },
        select: { customer_id: true, bill_to_customer_id: true },
      });
      expect(orders).toEqual(
        deliveries.map(() => ({
          customer_id: customerId,
          bill_to_customer_id: recipientId,
        })),
      );
      const changes = await tenantPrisma().auditLog.findMany({
        where: { entity_id: note.id, source: 'collective_recipient_change' },
        select: { before: true, after: true },
      });
      expect(changes).toEqual([
        {
          before: { recipient_customer_id: customerId },
          after: { recipient_customer_id: recipientId },
        },
      ]);

      const second = await bill(recipientId);
      expect(second.total_gross).toBe('376.80');
      expect(await openItems(customerId)).toEqual([]);
      expect(await openItems(recipientId)).toEqual(['376.80']);
      expect(await bookings()).toBe(before);
      await assertBilledOnce(deliveries);
    });

    it('WHEN the billing error is reversed THEN the first invoice counts again, unless there is a new one (case 25)', async () => {
      const customerId = await collectiveCustomer();
      const deliveries = await deliverAll(customerId);
      const invoice = await bill(customerId);
      const billed = await linksOf(deliveries);

      const first = await credit(invoice, { billingError: true });
      await assertBilledOnce(deliveries);
      await reverse(first).expect(201);
      expect(await linksOf(deliveries)).toEqual(billed);
      expect(await orderStatuses(deliveries)).toEqual([
        'INVOICED',
        'INVOICED',
        'INVOICED',
      ]);
      expect(await openItems(customerId)).toEqual(['376.80']);
      await assertBilledOnce(deliveries);

      const second = await credit(invoice, { billingError: true });
      await bill(customerId);
      await assertBilledOnce(deliveries);
      await expectReversalRefused(
        second,
        'CREDIT_NOTE_REVERSAL_DELIVERY_REBILLED',
        deliveries,
      );
    });

    it('WHEN two invoices of the same goods are credited THEN only one of them can come back', async () => {
      const customerId = await collectiveCustomer();
      const deliveries = [await deliver(customerId, FILTERS, 3)];
      const firstNote = await credit(await bill(customerId), {
        billingError: true,
      });
      const secondNote = await credit(await bill(customerId), {
        billingError: true,
      });
      await assertBilledOnce(deliveries);

      await reverse(firstNote).expect(201);
      await assertBilledOnce(deliveries);
      await expectReversalRefused(
        secondNote,
        'CREDIT_NOTE_REVERSAL_DELIVERY_REBILLED',
        deliveries,
      );
    });

    it('WHEN goods of the second invoice came back THEN the first one cannot come back', async () => {
      const customerId = await collectiveCustomer();
      const filters = await deliver(customerId, FILTERS, 3);
      const deliveries = [filters];
      const firstNote = await credit(await bill(customerId), {
        billingError: true,
      });
      const second = await bill(customerId);
      await credit(second, { part: filters.partId, quantity: 1 });
      await assertBilledOnce(deliveries);
      await credit(second, { billingError: true });
      await assertBilledOnce(deliveries);

      await expectReversalRefused(
        firstNote,
        'CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED',
        deliveries,
      );
    });

    it('WHEN the cause is missing THEN no credit note is created', async () => {
      const customerId = await collectiveCustomer();
      await deliver(customerId, FILTERS, 3);
      const invoice = await bill(customerId);

      const refused = await http('post', `/invoices/${invoice.id}/credit-notes`)
        .send({ date: invoice.date, reason: 'Fehler', mode: 'FULL' })
        .expect(422);

      expect(refused.body.code).toBe('CREDIT_NOTE_CAUSE_INVALID');
      expect(
        await tenantPrisma().creditNote.count({
          where: { original_invoice_id: invoice.id },
        }),
      ).toBe(0);
    });

    it('WHEN accounting takes over a request of sales THEN the credit note means returned goods', async () => {
      const customerId = await collectiveCustomer();
      const deliveries = [await deliver(customerId, FILTERS, 3)];
      const invoice = await bill(customerId);
      const requested = await http(
        'post',
        `/invoices/${invoice.id}/credit-note-requests`,
        await bearerOf(TenantMemberRole.SALES),
      )
        .send({ mode: 'FULL', reason: 'Ware zurück' })
        .expect(201);

      const draft = await http(
        'post',
        `/credit-note-requests/${requested.body.id}/convert`,
        await bearerOf(TenantMemberRole.ACCOUNTING),
      ).expect(201);

      expect(draft.body).toMatchObject({
        status: 'DRAFT',
        billingError: false,
        totalGross: '60.00',
      });
      await finalize(draft.body).expect(201);
      expect(await orderStatuses(deliveries)).toEqual(['INVOICED']);
      await assertBilledOnce(deliveries);
    });

    it('WHEN the rest of the invoice grew after the draft THEN the billing error is not issued', async () => {
      const customerId = await collectiveCustomer();
      const filters = await deliver(customerId, FILTERS, 3);
      const deliveries = [filters];
      const invoice = await bill(customerId);
      const goods = await credit(invoice, {
        part: filters.partId,
        quantity: 1,
      });
      const draft = await draftCredit(invoice, { billingError: true });
      await reverse(goods).expect(201);
      await assertBilledOnce(deliveries);

      const refused = await finalize(draft).expect(409);
      expect(refused.body.code).toBe('CREDIT_NOTE_BILLING_ERROR_NOT_FULL');
      expect(await orderStatuses(deliveries)).toEqual(['INVOICED']);
      await assertBilledOnce(deliveries);
    });

    it('WHEN goods come back after the release THEN credited pieces cannot come back again', async () => {
      const customerId = await collectiveCustomer();
      const filters = await deliver(customerId, FILTERS, 3);
      const deliveries = [filters];
      const invoice = await bill(customerId);
      await credit(invoice, { part: filters.partId, quantity: 2 });
      const note = await credit(invoice, { billingError: true });
      await assertBilledOnce(deliveries);

      const tooMany = await giveBack(filters.orderId, 3);
      expect([tooMany.status, tooMany.body.code]).toEqual([
        409,
        'SALES_DELIVERY_RETURN_EXCEEDED',
      ]);
      await giveBackOne(filters.orderId);
      await assertBilledOnce(deliveries);
      expect(await partOf(customerId)).toMatchObject({ total_net: '12.50' });
      await expectReversalRefused(
        note,
        'CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED',
        deliveries,
      );
    });

    it('WHEN an invoice has a free line THEN all its deliveries can be billed again', async () => {
      const customerId = await collectiveCustomer();
      const deliveries = [
        await deliver(customerId, FILTERS, 3),
        await deliver(customerId, FREE, 10),
      ];
      const invoice = await bill(customerId);
      await credit(invoice, { billingError: true });
      await assertBilledOnce(deliveries);
      expect(await partOf(customerId)).toMatchObject({
        delivery_count: 2,
        total_gross: '60.00',
      });

      await bill(customerId);
      expect(await orderStatuses(deliveries)).toEqual(['INVOICED', 'INVOICED']);
      await assertBilledOnce(deliveries);
    });

    it('WHEN reversal and new invoice are sent at once THEN exactly one of them succeeds', async () => {
      const customerId = await collectiveCustomer();
      const deliveries = await deliverAll(customerId);
      const note = await credit(await bill(customerId), { billingError: true });
      const { fingerprint } = await partOf(customerId);

      const answers = await Promise.all([
        reverse(note),
        issue(customerId, fingerprint),
      ]);

      expect(answers.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(await orderStatuses(deliveries)).toEqual([
        'INVOICED',
        'INVOICED',
        'INVOICED',
      ]);
      await assertBilledOnce(deliveries);
    });

    it('WHEN returned goods are in stock THEN their credit note cannot be reversed', async () => {
      const customerId = await collectiveCustomer();
      const battery = await deliver(customerId, BATTERY, 25);
      const deliveries = [battery];
      const note = await credit(await bill(customerId), {
        part: battery.partId,
        quantity: 1,
      });
      await receive(note, battery.partId, 1).expect(204);
      await assertBilledOnce(deliveries);
      await expectReversalRefused(
        note,
        'CREDIT_NOTE_REVERSAL_DELIVERY_RETURNED',
        deliveries,
      );
    });

    it('WHEN stock receipt and reversal are sent at once THEN exactly one of them succeeds', async () => {
      const customerId = await collectiveCustomer();
      const battery = await deliver(customerId, BATTERY, 25);
      const note = await credit(await bill(customerId), {
        part: battery.partId,
        quantity: 1,
      });

      const answers = await Promise.all([
        receive(note, battery.partId, 1),
        reverse(note),
      ]);

      expect(answers.filter((res) => res.status < 300)).toHaveLength(1);
      expect(answers.filter((res) => res.status === 409)).toHaveLength(1);
      await assertBilledOnce([battery]);
    });

    it('WHEN a billing error is issued twice with one key THEN both answers name the same credit note', async () => {
      const customerId = await collectiveCustomer();
      const deliveries = await deliverAll(customerId);
      const draft = await draftCredit(await bill(customerId), {
        billingError: true,
      });
      const usedNumbers = async () =>
        (await tenantPrisma().creditNoteSequence.findMany()).reduce(
          (sum, row) => sum + row.current,
          0,
        );
      const before = await usedNumbers();
      const key = randomUUID();

      const [first, second] = await Promise.all([
        finalize(draft, key),
        finalize(draft, key),
      ]);

      expect([first.status, second.status]).toEqual([201, 201]);
      expect(second.body.creditNumber).toBe(first.body.creditNumber);
      expect(await usedNumbers()).toBe(before + 1);
      const links = await linksOf(deliveries);
      expect(links.map((link) => link.released_by_credit_note_id)).toEqual([
        draft.id,
        draft.id,
        draft.id,
      ]);
      await assertBilledOnce(deliveries);
    });
  });

  it('WHEN 250 deliveries with 1,000 lines are billed THEN one request issues them', async () => {
    const customerId = await collectiveCustomer();
    const rows = await insertDeliveries({
      customerId,
      site: siteId,
      deliveries: 250,
      linesEach: 4,
    });
    const part = await partOf(customerId);
    expect(part).toMatchObject({ delivery_count: 250, line_count: 1000 });

    // Measured in CI: 1.8 s. Others wait at most 5 seconds for the finance lock, which this request holds for a part of
    // its time. The limit leaves room for a busy runner and still finds a database call per line.
    const startedAt = Date.now();
    const res = await issue(customerId, part.fingerprint);
    const elapsed = Date.now() - startedAt;

    expect(res.status).toBe(201);
    expect(res.body.total_gross).toBe('3600.00');
    expect(elapsed).toBeLessThan(10_000);
    expect(
      await tenantPrisma().invoiceDeliveryLine.count({
        where: { invoice_id: res.body.id },
      }),
    ).toBe(1000);
    expect(new Set(await statusesOf(rows.map((row) => row.orderId)))).toEqual(
      new Set(['INVOICED']),
    );
  }, 180_000);

  it('WHEN 100 customers have 2,000 deliveries with 20,000 lines THEN one page shows them in time (AUT-4540)', async () => {
    // A month of its own, so the page holds only these rows.
    const date = monthsAgo(2, 10);
    for (let index = 0; index < 100; index += 1) {
      await insertDeliveries({
        customerId: await collectiveCustomer(),
        site: siteId,
        deliveries: 20,
        linesEach: 10,
        date,
      });
    }

    // The browser stops waiting after 20 seconds.
    const startedAt = Date.now();
    const { body } = await overview(monthOf(date)).expect(200);
    const elapsed = Date.now() - startedAt;

    expect(body.rows).toHaveLength(100);
    for (const row of body.rows as OverviewRow[]) {
      expect(row).toMatchObject({
        delivery_count: 20,
        line_count: 200,
        total_gross: '720.00',
        problems: [],
      });
    }
    expect(elapsed).toBeLessThan(10_000);
  }, 180_000);
});
