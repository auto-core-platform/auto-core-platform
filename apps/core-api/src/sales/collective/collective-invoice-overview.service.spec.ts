import { Logger, NotFoundException } from '@nestjs/common';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  collectiveRecipient,
  collectiveTx,
  withBrandingWriter,
} from '../../invoices/collective/collective-invoice.spec.support.js';
import { CollectiveInvoiceOverviewService } from './collective-invoice-overview.service.js';
import { loadCollectiveSource } from './collective-invoice-source.js';
import {
  d,
  deliveryRow,
  lineRow,
  overviewDb,
  SCOPE,
  siteRow,
  sourceDb,
} from './collective-source.spec.support.js';

const recipient = (number: number) => ({
  ...collectiveRecipient,
  id: `customer-${number}`,
});

/** A line of the revenue group that has an account. */
const parts = (overrides: object = {}) =>
  lineRow({ revenue_group_id: 5, revenue_group_name: 'Parts', ...overrides });

const deliveryOf = (number: number, overrides: object = {}) =>
  deliveryRow({
    id: `delivery-${number}`,
    recipient_customer_id: `customer-${number}`,
    customer: recipient(number),
    lines: [parts()],
    ...overrides,
  });

const numbersTo = (count: number) =>
  Array.from({ length: count }, (_, index) => index + 1);

function setup(
  options: Partial<Parameters<typeof overviewDb>[0]> & { seller?: object } = {},
) {
  const {
    recipients = [recipient(1)],
    deliveries = [deliveryOf(1)],
    sites,
    seller,
  } = options;
  const db = {
    ...collectiveTx({ ...seller }),
    ...overviewDb({ recipients, deliveries, sites }),
  };
  const service = new CollectiveInvoiceOverviewService(
    db as never,
    { getTenantId: async () => 'tenant-1' } as never,
    { listAuthorizedSiteIds: async () => ['site-1', 'site-2'] } as never,
  );
  return {
    db,
    overview: (page?: number) =>
      withBrandingWriter(() =>
        service.overview({
          legalEntityId: 'entity-1',
          month: SCOPE.month,
          page,
        }),
      ),
  };
}

/** The calls of every database read, by model and operation. */
function callsOf({ $queryRaw, ...models }: ReturnType<typeof setup>['db']) {
  const reads: Record<
    string,
    Record<string, { mock: { calls: unknown[] } }>
  > = { ...models, raw: { $queryRaw } };
  return Object.entries(reads).flatMap(([model, operations]) =>
    Object.entries(operations).map(([name, read]) => [
      `${model}.${name}`,
      read.mock.calls.length,
    ]),
  );
}

describe('CollectiveInvoiceOverviewService (AUT-4540)', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('needs the same number of reads for 1 and for 100 customers', async () => {
    const one = setup();
    const many = setup({
      recipients: numbersTo(100).map(recipient),
      deliveries: numbersTo(100).map((number) => deliveryOf(number)),
    });

    expect((await one.overview()).rows).toHaveLength(1);
    const { rows, group_count } = await many.overview();

    expect(rows).toHaveLength(100);
    expect(group_count).toBe(100);
    expect(rows.flatMap((row) => row.problems)).toEqual([]);
    expect(callsOf(many.db)).toEqual(callsOf(one.db));
    expect(callsOf(one.db)).toContainEqual([
      'legalEntityFinanceSettings.findFirst',
      1,
    ]);
  });

  it('shows amounts and the fingerprint the issue expects', async () => {
    const { overview } = setup();
    const source = await loadCollectiveSource(
      sourceDb({
        recipient: recipient(1),
        deliveries: [deliveryOf(1)],
      }) as never,
      SCOPE,
    );

    await expect(overview()).resolves.toMatchObject({
      month: '2026-11',
      page: 1,
      page_count: 1,
      group_count: 1,
      rows: [
        {
          fingerprint: source.parts[0].fingerprint,
          recipient: { id: 'customer-1', name: 'Taxi Huber GmbH' },
          site: { id: 'site-1', name: 'Wien' },
          part_number: 1,
          part_count: 1,
          delivery_count: 1,
          total_net: '50.00',
          total_tax: '10.00',
          total_gross: '60.00',
          returned_net: '0.00',
          blocked_customers: [],
          problems: [],
        },
      ],
    });
  });

  it('keeps the page when the check of one customer fails unexpectedly', async () => {
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const { overview } = setup({
      recipients: numbersTo(3).map(recipient),
      deliveries: [
        deliveryOf(1),
        deliveryOf(2, { sales_order: null }),
        deliveryOf(3),
      ],
    });

    const { rows } = await overview();

    expect(rows.map((row) => [row.total_gross, row.problems])).toEqual([
      ['60.00', []],
      ['60.00', [{ code: 'HTTP_500' }]],
      ['60.00', []],
    ]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toBe(
      'Collective invoice check failed: recipient customer-2, site site-1, month 2026-11',
    );
  });

  it('has one row per site, each with the calendar of its site', async () => {
    // Half past midnight on 1 December in Vienna, still November in London.
    jest.useFakeTimers({
      now: new Date('2026-11-30T23:30:00.000Z'),
      doNotFake: ['setImmediate', 'nextTick'],
    });
    const { overview } = setup({
      sites: [
        siteRow(),
        siteRow({ id: 'site-2', name: 'London', timezone: 'Europe/London' }),
      ],
      deliveries: [
        deliveryOf(1),
        deliveryOf(1, { id: 'delivery-2', site_id: 'site-2' }),
      ],
    });

    const { rows } = await overview();

    expect(
      rows.map((row) => [
        row.site.name,
        row.month_finished,
        row.vat_may_belong_to_old_month,
      ]),
    ).toEqual([
      ['London', false, false],
      ['Wien', true, false],
    ]);
  });

  it('shows a divided group as two rows', async () => {
    const { overview } = setup({
      deliveries: numbersTo(251).map((number) =>
        deliveryOf(1, { id: `delivery-${number}` }),
      ),
    });

    const { rows, group_count } = await overview();

    expect(group_count).toBe(1);
    expect(
      rows.map((row) => [row.part_number, row.part_count, row.delivery_count]),
    ).toEqual([
      [1, 2, 250],
      [2, 2, 1],
    ]);
  });

  it('adds up what came back of the billed deliveries', async () => {
    const back = (id: string, quantity: number) =>
      parts({
        id,
        net_amount: d('10.00'),
        quantity: d(3),
        returns: [{ quantity: d(quantity) }],
      });
    const { db, overview } = setup({
      deliveries: [
        deliveryOf(1, { lines: [back('partly', 1), back('all', 3)] }),
      ],
    });

    const { rows } = await overview();

    expect(rows).toEqual([
      expect.objectContaining({
        line_count: 1,
        total_net: '6.67',
        returned_net: '13.33',
      }),
    ]);
    // A delivery that came back completely has the order state CANCELLED.
    const open = { where: { sales_order: { status: 'DELIVERED' } } };
    expect(db.salesDelivery.groupBy.mock.calls[0][0]).toMatchObject(open);
    expect(db.salesDelivery.findMany.mock.calls[0][0]).toMatchObject(open);
  });

  it('still names missing payment terms', async () => {
    const { overview } = setup({ seller: { payment_terms_days: null } });
    const { rows } = await overview();
    expect(rows[0].problems).toEqual([
      { code: 'INVOICE_PAYMENT_TERMS_MISSING' },
    ]);
  });

  it('answers with the last page when a later one is asked for', async () => {
    const { overview } = setup({
      recipients: numbersTo(101).map(recipient),
      deliveries: numbersTo(101).map((number) => deliveryOf(number)),
    });
    const result = await overview(9);
    expect(result).toMatchObject({ page: 2, page_count: 2, group_count: 101 });
    expect(result.rows).toHaveLength(1);
  });

  it('refuses a company without an authorized site', async () => {
    const { db, overview } = setup({ sites: [] });
    await expect(overview()).rejects.toBeInstanceOf(NotFoundException);
    expect(db.site.findMany.mock.calls[0][0]).toMatchObject({
      where: {
        tenant_id: 'tenant-1',
        id: { in: ['site-1', 'site-2'] },
        legal_entity_id: 'entity-1',
      },
    });
    expect(db.salesDelivery.groupBy).not.toHaveBeenCalled();
  });
});
