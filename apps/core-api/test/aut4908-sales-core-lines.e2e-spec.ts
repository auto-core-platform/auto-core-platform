import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { seedInvoiceReadyCustomer } from './invoice-snapshot-v2-test-utils.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { createPickBin } from './helpers/sales-pick-fixtures.js';
import { teardownTestApp } from './test-lifecycle.js';
import { runInTestSession } from './helpers/role-session.js';
import { TransactionType } from '@prisma/client';

jest.setTimeout(120000);

type Line = {
  id: string;
  description: string;
  quantity: string;
  unit_price: string;
  tax_rate: string | number;
  line_kind?: string | null;
  linked_line_id?: string | null;
};

const DEPOSIT = 'Batteriepfand';

/** AUT-4908: battery deposit, core charge and old-part VAT on a sales order. */
describe.each([
  ['AT', 20],
  ['DE', 19],
] as const)('Sales order core lines (%s, e2e, AUT-4908)', (country, rate) => {
  let suite: AccountingInvoiceSuite;
  let batteryId: string;
  let exchangeId: string;

  const http = (method: 'post' | 'patch' | 'get' | 'put', path: string) =>
    request(suite.app.getHttpServer())
      [method](`/api${path}`)
      .set('Authorization', `Bearer ${suite.authToken}`);

  const stockedPart = async (data: Record<string, unknown>) => {
    const item = await suite.tenantPrisma.catalogItem.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        sku: `A4908-${randomUUID().slice(0, 8)}`,
        name: 'Teil',
        cost_price: 40,
        retail_price: 100,
        ...data,
      },
    });
    const binId = await createPickBin(
      suite.tenantPrisma,
      suite.tenant.tenantId,
      suite.siteId,
      `B-${randomUUID().slice(0, 8)}`,
    );
    await runInTestSession(suite.tenant, suite.siteId, () =>
      suite.app.get(LedgerService).recordTransactions([
        {
          itemId: item.id,
          locationId: binId,
          quantity: 20,
          type: TransactionType.PURCHASE_RECEIPT,
          referenceId: randomUUID(),
          costBasis: 40,
        },
      ]),
    );
    return item.id;
  };

  const partRow = (
    catalogItemId: string,
    quantity: number,
    extra: Record<string, unknown> = {},
  ) => ({
    catalog_item_id: catalogItemId,
    description: 'Teil',
    quantity,
    unit_price: 100,
    tax_rate: rate,
    ...extra,
  });

  const createOrder = async (items: object[]) =>
    (
      await http('post', '/sales-orders')
        .send({ customer_id: suite.customerId, items })
        .expect(201)
    ).body as {
      id: string;
      items: Line[];
      total_amount: string;
      core_line_country?: string;
    };

  const linesOf = async (orderId: string) =>
    (await http('get', `/sales-orders/${orderId}`).expect(200)).body
      .items as Line[];

  const linkedOf = async (orderId: string) =>
    (await linesOf(orderId)).filter((line) => line.linked_line_id);

  const update = (orderId: string, items: object[]) =>
    http('patch', `/sales-orders/${orderId}`).send({ items }).expect(200);

  const invoice = async (orderId: string) => {
    await http('patch', `/sales-orders/${orderId}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    const draft = await http('post', `/sales-orders/${orderId}/create-invoice`)
      .send({})
      .expect(201);
    await http('put', `/sales/invoices/${draft.body.id}/finalize`)
      .send({})
      .expect(200);
    return suite.tenantPrisma.invoice.findFirstOrThrow({
      where: { id: draft.body.id },
      include: { items: { orderBy: { position: 'asc' } } },
    });
  };

  const snapshotItems = (stored: { snapshot: unknown }) =>
    (
      stored.snapshot as {
        items: Array<{
          id: string;
          description: string;
          line_kind?: string;
          accounting_allocation?: unknown;
        }>;
      }
    ).items;

  /** The draft of a confirmed order, its lines as the page sends them back, and one save of it. */
  const openDraft = async (orderId: string) => {
    const created = await http(
      'post',
      `/sales-orders/${orderId}/create-invoice`,
    )
      .send({})
      .expect(201);
    const draft = (
      await http('get', `/sales/invoices/${created.body.id}`).expect(200)
    ).body as {
      id: string;
      items: Array<Line & { catalog_item_id: string | null }>;
    };
    const [part, deposit] = draft.items.map((item) => ({
      id: item.id,
      catalogItemId: item.catalog_item_id ?? undefined,
      description: item.description,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unit_price),
      taxRate: Number(item.tax_rate),
    }));
    const save = async (items: object[], customerId = suite.customerId) => {
      const saved = await http('patch', `/sales/invoices/${draft.id}`)
        .send({ customerId, items })
        .expect(200);
      return {
        gross: Number(saved.body.total_gross),
        lines: (saved.body.items as Line[]).map((line) => [
          line.description,
          Number(line.quantity),
        ]),
      };
    };
    return { part, deposit, save };
  };

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite(`aut4908-${country}`, country);
    const profile =
      await suite.tenantPrisma.legalEntityAccountingProfile.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId },
      });
    const rules = profile.mapping_rules as Array<Record<string, string>>;
    await suite.tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: {
        mapping_rules: [
          ...rules,
          ...['core_charge', 'core_refund', 'altteil_vat'].map((key, i) => ({
            ...rules[0],
            sourceCategoryKey: key,
            sourceCategoryLabel: key,
            revenueAccount: String(8700 + i),
          })),
        ],
      },
    });
    batteryId = await stockedPart({ is_starter_battery: true });
    exchangeId = await stockedPart({
      is_exchange_part: true,
      core_charge_net: 50,
    });
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  if (country === 'DE') {
    it('WHEN the battery question is not answered THEN the invoice is refused naming the line', async () => {
      const order = await createOrder([partRow(batteryId, 1)]);
      expect(order.core_line_country).toBe('DE');
      expect(order.items).toHaveLength(1);
      await http('patch', `/sales-orders/${order.id}`)
        .send({ status: 'CONFIRMED' })
        .expect(200);

      const refused = await http(
        'post',
        `/sales-orders/${order.id}/create-invoice`,
      )
        .send({})
        .expect(422);
      expect(refused.body).toMatchObject({
        code: 'SALES_BATTERY_ANSWER_MISSING',
        params: { line: 'Teil' },
      });
      expect(
        await suite.tenantPrisma.invoice.count({
          where: { sales_order_id: order.id },
        }),
      ).toBe(0);
    });

    it('WHEN one of three old batteries comes back THEN two deposits of 6.30 net are invoiced', async () => {
      const order = await createOrder([
        partRow(batteryId, 3, { returned_core_quantity: 1 }),
      ]);
      const [deposit] = await linkedOf(order.id);
      expect(deposit).toMatchObject({
        description: DEPOSIT,
        line_kind: 'BATTERY_DEPOSIT',
      });
      expect(Number(deposit.quantity)).toBe(2);
      expect(Number(deposit.unit_price)).toBe(6.3);
      // No article: the deposit is no goods sold without cost, so margin and below-cost warnings skip it.
      expect(deposit).toMatchObject({
        catalog_item_id: null,
        below_cost: false,
      });

      const issued = await invoice(order.id);
      // 300 parts + 12.60 deposit, all at 19 %.
      expect(Number(issued.total_net)).toBe(312.6);
      expect(Number(issued.total_gross)).toBe(371.99);
      const line = snapshotItems(issued).find(
        (item) => item.line_kind === 'BATTERY_DEPOSIT',
      )!;
      expect(JSON.stringify(line.accounting_allocation)).toContain('8700');
    });

    it('WHEN the old battery comes back after the invoice THEN only the deposit is refunded', async () => {
      const order = await createOrder([
        partRow(batteryId, 1, { returned_core_quantity: 0 }),
      ]);
      const issued = await invoice(order.id);
      const deposit = issued.items.find(
        (item) => item.line_kind === 'BATTERY_DEPOSIT',
      )!;
      const note = await http('post', `/invoices/${issued.id}/credit-notes`)
        .send({
          date: issued.date.toISOString().slice(0, 10),
          reason: 'Altbatterie zurückgegeben',
          mode: 'PARTIAL',
          lines: [{ originalItemId: deposit.id, quantity: '1' }],
        })
        .expect(201);
      await http('post', `/credit-notes/${note.body.id}/finalize`)
        .send({
          expectedVersion: note.body.version,
          idempotencyKey: randomUUID(),
        })
        .expect(201);
      const booked = await suite.tenantPrisma.creditNote.findFirstOrThrow({
        where: { id: note.body.id },
      });
      expect(Math.abs(Number(booked.total_gross))).toBe(7.5);
      expect(JSON.stringify(booked)).toContain('8701');
    });

    it('WHEN an exchange part is invoiced THEN core charge and old-part VAT are on the invoice', async () => {
      const order = await createOrder([partRow(exchangeId, 1)]);
      const issued = await invoice(order.id);
      expect(issued.items.map((item) => item.line_kind)).toEqual([
        'PART_EXCHANGE',
        'ALTTEIL_VAT',
        'CORE_CHARGE',
      ]);
      // 150 net at 19 % plus 19 % on 10 % of the list price of 100.
      expect(Number(issued.total_net)).toBe(150);
      expect(Number(issued.total_gross)).toBe(180.4);
    });

    it.each(['walk-in', 'known'] as const)(
      'WHEN a %s customer pays a battery at the counter THEN the answer is asked first and the deposit is paid',
      async (kind) => {
        const customerId =
          kind === 'known'
            ? suite.customerId
            : ((
                await http('post', '/sales-orders/walk-in-customer').expect(200)
              ).body.customer.id as string);
        const order = (
          await http('post', '/sales-orders')
            .send({
              customer_id: customerId,
              items: [partRow(batteryId, 1)],
            })
            .expect(201)
        ).body as { id: string };
        const checkout = async () =>
          (await http('get', `/sales-orders/${order.id}/checkout`).expect(200))
            .body as { gross: string; amountToPay: string };
        const createDraft = () =>
          http('post', `/sales-orders/${order.id}/create-invoice`).send({});

        const refused = await createDraft().expect(422);
        expect(refused.body).toMatchObject({
          code: 'SALES_BATTERY_ANSWER_MISSING',
          params: { line: 'Teil' },
        });
        const billed = { sales_order_id: order.id };
        expect(await suite.tenantPrisma.invoice.count({ where: billed })).toBe(
          0,
        );
        expect(
          await suite.tenantPrisma.payment.count({
            where: { invoice: billed },
          }),
        ).toBe(0);

        await update(order.id, [
          partRow(batteryId, 1, { returned_core_quantity: 0 }),
        ]);
        expect(await checkout()).toMatchObject({
          gross: '126.50',
          amountToPay: '126.50',
        });
        const draft = await createDraft().expect(201);
        await http('put', `/sales/invoices/${draft.body.id}/finalize`)
          .send({})
          .expect(200);
        await http('post', `/invoices/${draft.body.id}/transfer-payments`)
          .send({
            idempotencyKey: randomUUID(),
            bookingDate: viennaToday(),
            amount: '126.50',
            reference: 'Kasse',
          })
          .expect(201);

        const paid = await suite.tenantPrisma.payment.findMany({
          where: { invoice: billed },
        });
        expect(paid.map((payment) => payment.amount.toFixed(2))).toEqual([
          '126.50',
        ]);
        expect((await checkout()).amountToPay).toBe('0.00');
      },
    );

    it('WHEN a draft is saved THEN the deposit follows its part whatever is sent for it', async () => {
      const order = await createOrder([
        partRow(batteryId, 1, { returned_core_quantity: 0 }),
      ]);
      await http('patch', `/sales-orders/${order.id}`)
        .send({ status: 'CONFIRMED' })
        .expect(200);
      const { part, deposit, save } = await openDraft(order.id);
      const unchanged = {
        gross: 126.5,
        lines: [
          ['Teil', 1],
          [DEPOSIT, 1],
        ],
      };

      // Unchanged, linked line left out, linked line renamed and repriced.
      await expect(save([part, deposit])).resolves.toEqual(unchanged);
      await expect(save([part])).resolves.toEqual(unchanged);
      await expect(
        save([
          part,
          { ...deposit, description: 'Batteriepfand 70 Ah', unitPrice: 1 },
        ]),
      ).resolves.toEqual(unchanged);
      await expect(save([{ ...part, quantity: 2 }])).resolves.toEqual({
        // 212.60 net: VAT is rounded on the sum of the rate, not per unit.
        gross: 252.99,
        lines: [
          ['Teil', 2],
          [DEPOSIT, 2],
        ],
      });
      // Part removed: its deposit leaves with it.
      await expect(
        save([
          {
            description: 'Wischerblatt',
            quantity: 1,
            unitPrice: 10,
            taxRate: 19,
          },
        ]),
      ).resolves.toEqual({ gross: 11.9, lines: [['Wischerblatt', 1]] });
    });

    const confirmed = async (items: object[]) => {
      const order = await createOrder(items);
      await http('patch', `/sales-orders/${order.id}`)
        .send({ status: 'CONFIRMED' })
        .expect(200);
      return order.id;
    };

    it('WHEN a line gets another article with its answers THEN the answers stay', async () => {
      const order = await createOrder([partRow(await stockedPart({}), 1)]);
      const [wiper] = order.items;
      const updated = await http('patch', `/sales-orders/${order.id}`)
        .send({
          items: [
            {
              id: wiper.id,
              ...partRow(exchangeId, 1, { core_charge_removed: true }),
            },
          ],
        })
        .expect(200);

      expect(
        (updated.body.items as Line[]).map((line) => line.line_kind),
      ).toEqual(['PART_EXCHANGE']);
    });

    it('WHEN a change in the draft is changed back THEN old-part VAT and deposit are there again', async () => {
      const exchange = await openDraft(
        await confirmed([partRow(exchangeId, 1)]),
      );
      const { part, save } = exchange;
      await expect(save([{ ...part, taxRate: 7 }])).resolves.toMatchObject({
        gross: 160.5,
      });
      await expect(save([part])).resolves.toMatchObject({ gross: 180.4 });

      const farmer = await seedInvoiceReadyCustomer(
        suite.prisma,
        suite.tenant.tenantId,
      );
      await suite.tenantPrisma.customer.update({
        where: { id: farmer.id },
        data: { vat_flat_rate_farmer: true },
      });
      await expect(save([part], farmer.id)).resolves.toMatchObject({
        gross: 178.5,
      });
      await expect(save([part])).resolves.toMatchObject({ gross: 180.4 });

      const battery = await openDraft(
        await confirmed([partRow(batteryId, 3, { returned_core_quantity: 1 })]),
      );
      await expect(
        battery.save([{ ...battery.part, quantity: 1 }]),
      ).resolves.toMatchObject({ gross: 119, lines: [['Teil', 1]] });
      await expect(battery.save([battery.part])).resolves.toMatchObject({
        gross: 371.99,
        lines: [
          ['Teil', 3],
          [DEPOSIT, 2],
        ],
      });
    });
  } else {
    it('WHEN a deposit is billed on the collective invoice THEN it keeps its kind and account', async () => {
      await suite.tenantPrisma.salesDelivery.updateMany({
        where: { tenant_id: suite.tenant.tenantId },
        data: { delivery_date: new Date(Date.UTC(2000, 0, 1)) },
      });
      const order = await createOrder([
        partRow(batteryId, 1, { deposit_unit_net: 5 }),
      ]);
      await collectiveCustomer();
      await http('patch', `/sales-orders/${order.id}`)
        .send({ status: 'CONFIRMED' })
        .expect(200);
      const delivery = await handOver(order.id).expect(201);
      // A month that has ended, seen from today.
      const now = new Date();
      const lastMonth = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15),
      );
      await suite.tenantPrisma.salesDelivery.update({
        where: { id: delivery.body.id },
        data: { delivery_date: lastMonth },
        select: { id: true },
      });
      const preview = await http(
        'get',
        `/sales/collective-invoices/preview?recipientCustomerId=${suite.customerId}&siteId=${suite.siteId}&month=${lastMonth.toISOString().slice(0, 7)}`,
      ).expect(200);
      const issuedId: string = (
        await http('post', '/sales/collective-invoices')
          .set('Idempotency-Key', randomUUID())
          .send({
            recipientCustomerId: suite.customerId,
            siteId: suite.siteId,
            month: lastMonth.toISOString().slice(0, 7),
            fingerprint: preview.body.parts[0].fingerprint,
          })
          .expect(201)
      ).body.id;
      const stored = await suite.tenantPrisma.invoice.findFirstOrThrow({
        where: { id: issuedId },
        include: { items: { orderBy: { position: 'asc' } } },
      });
      const deposit = stored.items.find(
        (item) => item.line_kind === 'BATTERY_DEPOSIT',
      )!;
      expect(deposit.linked_line_id).not.toBeNull();
      const line = snapshotItems(stored).find(
        (item) => item.line_kind === 'BATTERY_DEPOSIT',
      )!;
      expect(JSON.stringify(line.accounting_allocation)).toContain('8700');
    });

    it('WHEN a battery is sold in Austria THEN no question is asked and a typed deposit is billed', async () => {
      const order = await createOrder([partRow(batteryId, 2)]);
      expect(await linkedOf(order.id)).toEqual([]);

      await update(order.id, [
        partRow(batteryId, 2, { id: order.items[0].id, deposit_unit_net: 5 }),
      ]);
      const [deposit] = await linkedOf(order.id);
      expect(Number(deposit.quantity)).toBe(2);
      expect(Number(deposit.unit_price)).toBe(5);

      const issued = await invoice(order.id);
      expect(Number(issued.total_net)).toBe(210);
      expect(JSON.stringify(snapshotItems(issued))).not.toContain('BattDG');
    });
  }

  const collectiveCustomer = async () => {
    await suite.prisma.tenant.update({
      where: { id: suite.tenant.tenantId },
      data: { counter_collective_billing_enabled: true },
      select: { id: true },
    });
    await suite.tenantPrisma.customer.update({
      where: { id: suite.customerId },
      data: { counter_collective_billing: true },
      select: { id: true },
    });
  };

  const handOver = (orderId: string) =>
    http('post', `/sales-orders/${orderId}/hand-over`)
      .set('Idempotency-Key', randomUUID())
      .send({});

  const confirmed = async (items: object[]) => {
    await collectiveCustomer();
    const order = await createOrder(items);
    await http('patch', `/sales-orders/${order.id}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    return order;
  };

  it('WHEN a battery handed over on a delivery note comes back THEN its deposit comes back with it', async () => {
    const order = await confirmed([
      partRow(
        batteryId,
        2,
        country === 'DE'
          ? { returned_core_quantity: 0 }
          : { deposit_unit_net: 5 },
      ),
    ]);
    await handOver(order.id).expect(201);
    const detail = await http('get', `/sales-orders/${order.id}`).expect(200);
    const delivered = detail.body.delivery.lines as Array<{
      id: string;
      description: string;
    }>;
    expect(delivered.map((line) => line.description)).toEqual([
      'Teil',
      DEPOSIT,
    ]);
    const binId = (
      await suite.tenantPrisma.storageLocation.findFirstOrThrow({
        where: { site_id: suite.siteId, type: 'bin' },
      })
    ).id;

    await http('post', `/sales-orders/${order.id}/delivery/returns`)
      .set('Idempotency-Key', randomUUID())
      .send({
        delivery_line_id: delivered[0].id,
        quantity: 1,
        reason: 'Falsches Teil',
        location_id: binId,
      })
      .expect(201);

    const returns = await suite.tenantPrisma.salesDeliveryReturn.findMany({
      where: { delivery_line: { delivery: { sales_order_id: order.id } } },
    });
    expect(returns.map((row) => Number(row.quantity))).toEqual([1, 1]);
  });

  if (country === 'DE') {
    it('WHEN an order is not ready for a collective invoice THEN no delivery note is issued', async () => {
      const unanswered = await confirmed([partRow(batteryId, 1)]);
      const refused = await handOver(unanswered.id).expect(422);
      expect(refused.body.code).toBe('SALES_BATTERY_ANSWER_MISSING');

      // The collective invoice adds no old-part VAT line, so this one is invoiced on its own.
      const exchange = await confirmed([partRow(exchangeId, 1)]);
      const detail = await http('get', `/sales-orders/${exchange.id}`).expect(
        200,
      );
      expect(detail.body.handover_offered).toBe(false);
      await handOver(exchange.id).expect(409);
    });
  }

  it('WHEN the quantity of an exchange part changes or the old part comes at once THEN the core charge follows', async () => {
    const order = await createOrder([partRow(exchangeId, 1)]);
    const id = order.items[0].id;
    expect(Number(order.total_amount)).toBe(150);

    await update(order.id, [partRow(exchangeId, 3, { id })]);
    expect(Number((await linkedOf(order.id))[0].quantity)).toBe(3);

    await update(order.id, [
      partRow(exchangeId, 3, { id, core_charge_removed: true }),
    ]);
    expect(await linkedOf(order.id)).toEqual([]);
    // A later save does not propose it again.
    await update(order.id, [partRow(exchangeId, 2, { id })]);
    expect(await linkedOf(order.id)).toEqual([]);
  });

  it('WHEN only part of the stock is there THEN both orders carry their own core charge', async () => {
    const order = await createOrder([partRow(exchangeId, 100)]);
    await http('patch', `/sales-orders/${order.id}`)
      .send({ status: 'CONFIRMED' })
      .expect(200);
    await http('post', `/sales-orders/${order.id}/create-partial-invoice`)
      .send({})
      .expect(201);

    const followUp = await suite.tenantPrisma.salesOrder.findFirstOrThrow({
      where: { follow_up_of_id: order.id },
    });
    for (const id of [order.id, followUp.id]) {
      const lines = await linesOf(id);
      const part = lines.find((line) => !line.linked_line_id)!;
      const charge = lines.find((line) => line.linked_line_id === part.id)!;
      expect(charge.quantity).toBe(part.quantity);
    }
  });
});
