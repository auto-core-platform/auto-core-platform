import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import {
  d,
  deliveryRow,
  lineRow,
  recipientRow,
  SCOPE,
  sourceDb,
} from './collective-source.spec.support.js';

interface Input {
  recipient: unknown;
  issueDate: Date;
  lines: { itemId: string }[];
}

const prepareCollectiveInvoice =
  jest.fn<(tx: unknown, input: Input) => Promise<unknown>>();

// These paths are read by jest at run time, before the module under test is loaded.
jest.unstable_mockModule(
  '../../invoices/collective/collective-invoice-snapshot.js',
  () => ({ prepareCollectiveInvoice }),
);
jest.unstable_mockModule('../../site/document-retarget.helpers.js', () => ({
  lockLegalEntityAndAssertActive: jest.fn(async () => undefined),
  lockSitesBeforeFinanceSettings: jest.fn(async () => undefined),
}));

const { claimOf, issueCollectiveInvoice } =
  await import('./collective-invoice-issue.js');
const { loadCollectiveSource } = await import('./collective-invoice-source.js');

/** Half a second before New Year in Vienna; the clock passes midnight while the invoice is prepared. */
const LOCKED_AT = new Date('2026-12-31T22:59:59.500Z');
const AFTER_MIDNIGHT = new Date('2026-12-31T23:00:01.000Z');

type Row = Record<string, unknown>;

/** What the e-invoice decision reads; this seller issues ordinarily. */
const ordinarySeller = {
  id: 'entity-1',
  country_iso: 'AT',
  eInvoiceSetting: null,
  eInvoiceApprovals: [],
  eInvoiceRecipients: [],
};

/** Complete for an XRechnung, which this recipient requires. */
const structuredSeller = {
  ...ordinarySeller,
  country_iso: 'DE',
  name: 'Synthetic Werkstatt GmbH',
  address_street: 'Hauptstrasse 1',
  address_zip: '10115',
  address_city: 'Berlin',
  vat_id: 'DE123456789',
  tax_number: null,
  iban: 'DE02120300000000202051',
  email: 'office@example.test',
  phone: '+49 30 1234567',
  seller_contact_name: 'Erika Muster',
  electronic_address: 'office@example.test',
  electronic_address_scheme: 'EM',
  payment_means_code: '58',
  eInvoiceSetting: {
    entitled: true,
    enabled: true,
    profile_codes: ['XRECHNUNG_CII_3_0'],
  },
  eInvoiceRecipients: [
    { customer_type: 'B2B', required_profile: 'XRECHNUNG_CII_3_0' },
  ],
};

function fakeTx(
  options: Parameters<typeof sourceDb>[0],
  claimed: number,
  seller: object,
) {
  const data = () =>
    jest.fn(async (args: { data: Row | Row[] }) => args.data as Row);
  const count = (value: number) =>
    jest.fn(async (_args: unknown) => ({ count: value }));
  const db = sourceDb(options);
  return {
    ...db,
    salesDelivery: { ...db.salesDelivery, updateMany: count(2) },
    salesOrder: { updateMany: count(claimed) },
    $queryRaw: jest.fn(async () => []),
    legalEntity: { findFirst: jest.fn(async () => seller) },
    legalEntityFinanceSettings: {
      findFirst: jest.fn(async () => ({
        id: 'settings-1',
        invoice_prefix: 'RE-{YYYY}-',
        lock_date: null,
      })),
      update: jest.fn(async () => ({})),
    },
    financeSettings: { updateMany: count(1) },
    invoiceSequence: { upsert: jest.fn(async () => ({ current: 7 })) },
    invoice: { count: jest.fn(async () => 0), create: data() },
    invoiceItem: { createMany: data() },
    invoiceDeliveryLine: { createMany: data() },
    invoiceBrandAssetReference: { create: data() },
    auditLog: { createMany: data() },
  };
}

const deliveries = [
  deliveryRow(),
  deliveryRow({
    id: 'delivery-2',
    sales_order_id: 'order-2',
    delivery_number: 'LS-2026-000002',
    lines: [
      lineRow({
        id: 'line-2',
        catalog_item_id: 'part-2',
        quantity: d(2),
        unit_price: d(80),
        line_discount_type: 'PERCENTAGE',
        line_discount_value: d(10),
        net_amount: d(144),
      }),
    ],
  }),
];

function prepared(input: Input, total = ['194.00', '38.80', '232.80']) {
  return {
    snapshot: {
      total_net: total[0],
      total_tax: total[1],
      total_gross: total[2],
      items: input.lines.map((line) => ({ id: line.itemId })),
      deliveries: [],
    },
    invoiceDate: new Date('2026-12-31T12:00:00.000Z'),
    dueDate: new Date('2027-01-14T12:00:00.000Z'),
    supplyFrom: new Date('2026-11-03T12:00:00.000Z'),
    supplyTo: new Date('2026-11-10T12:00:00.000Z'),
    allocations: new Map(
      input.lines.map((line) => [line.itemId, { revenueAccount: '8400' }]),
    ),
    logoAssetId: null,
    eInvoiceProfile: null,
  };
}

async function setup({
  recipient = recipientRow(),
  claimed = 2,
  dto = {},
  role = 'ACCOUNTING',
  seller = ordinarySeller,
}: {
  recipient?: object;
  claimed?: number;
  dto?: object;
  role?: string;
  seller?: object;
} = {}) {
  const source = await loadCollectiveSource(
    sourceDb({ deliveries, recipient }) as never,
    SCOPE,
  );
  const [part] = source.parts;
  const tx = fakeTx({ deliveries, recipient }, claimed, seller);
  const audit = { recordTenantMutation: jest.fn(async () => undefined) };
  const { tenantId: _tenantId, ...scope } = SCOPE;
  return {
    tx,
    audit,
    recipient,
    issue: () =>
      issueCollectiveInvoice(
        tx as never,
        audit as never,
        {
          scope: SCOPE,
          authorizedSiteIds: ['site-1'],
          idempotencyKey: 'key-1',
          dto: { ...scope, fingerprint: part.fingerprint, ...dto },
          authUser: { userId: 'user-1', role },
        },
        claimOf('entity-1', part),
        null,
      ),
  };
}

describe('issue of a collective invoice (AUT-4537)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: LOCKED_AT });
    prepareCollectiveInvoice.mockReset();
    prepareCollectiveInvoice.mockImplementation(async (_tx, input) => {
      jest.setSystemTime(AFTER_MIDNIGHT);
      return prepared(input);
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('numbers the invoice in the year of its date, also when the clock is past New Year', async () => {
    const { tx, issue } = await setup();
    await issue();

    expect(prepareCollectiveInvoice.mock.calls[0][1].issueDate).toEqual(
      LOCKED_AT,
    );
    expect(tx.invoice.create.mock.calls[0][0].data).toMatchObject({
      invoice_number: 'RE-2026-0007',
      date: new Date('2026-12-31T12:00:00.000Z'),
      due_date: new Date('2027-01-14T12:00:00.000Z'),
      status: 'FINALIZED',
      origin: 'COLLECTIVE_COUNTER',
      idempotency_key: 'key-1',
      customer_id: 'customer-1',
    });
  });

  it('stores every item with its article, position and delivery line', async () => {
    const { tx, issue } = await setup();
    await issue();

    const items = tx.invoiceItem.createMany.mock.calls[0][0].data as Row[];
    expect(
      items.map((row) => [
        row.catalog_item_id,
        row.position,
        String(row.line_total),
        row.accounting_snapshot,
      ]),
    ).toEqual([
      ['part-1', 0, '50', { revenueAccount: '8400' }],
      ['part-2', 1, '160', { revenueAccount: '8400' }],
    ]);
    const links = tx.invoiceDeliveryLine.createMany.mock.calls[0][0]
      .data as Row[];
    expect(
      links.map((row) => [
        row.invoice_item_id,
        row.delivery_line_id,
        String(row.quantity),
        String(row.net_amount),
      ]),
    ).toEqual([
      [items[0].id, 'line-1', '4', '50'],
      [items[1].id, 'line-2', '2', '144'],
    ]);
  });

  it('reads the recipient once and freezes that row', async () => {
    const { tx, recipient, issue } = await setup();
    await issue();

    expect(tx.customer.findFirst).toHaveBeenCalledTimes(1);
    expect(prepareCollectiveInvoice.mock.calls[0][1].recipient).toBe(recipient);
  });

  it('writes one audit entry without names', async () => {
    const { audit, issue } = await setup();
    await issue();

    expect(audit.recordTenantMutation).toHaveBeenCalledTimes(1);
    const [entry] = audit.recordTenantMutation.mock.calls[0] as unknown as [
      Row,
    ];
    expect(entry).toMatchObject({
      source: 'collective_invoice_issue',
      after: {
        invoice_number: 'RE-2026-0007',
        origin: 'COLLECTIVE_COUNTER',
        billing_month: '2026-11',
        delivery_count: 2,
      },
    });
    expect(JSON.stringify(entry)).not.toContain('Bau');
  });

  it('stops when one of the orders is not waiting any more', async () => {
    const { tx, issue } = await setup({ claimed: 1 });

    await expect(issue()).rejects.toMatchObject({
      response: { code: 'COLLECTIVE_PREVIEW_STALE' },
    });
    expect(tx.salesDelivery.findMany).not.toHaveBeenCalled();
    expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
  });

  it('takes no number for a blocked customer or a refused snapshot', async () => {
    const blocked = await setup({
      recipient: recipientRow({ block_level: 'INVOICING' }),
    });
    await expect(blocked.issue()).rejects.toMatchObject({
      response: { code: 'CUSTOMER_BLOCKED_INVOICING' },
    });
    expect(prepareCollectiveInvoice).not.toHaveBeenCalled();

    const refused = await setup();
    prepareCollectiveInvoice.mockRejectedValue(new Error('refused'));
    await expect(refused.issue()).rejects.toThrow('refused');
    for (const { tx } of [blocked, refused]) {
      expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
      expect(tx.invoice.create).not.toHaveBeenCalled();
    }
  });

  it('takes no number when an e-invoice is required but was not checked (AUT-4542)', async () => {
    const { tx, issue } = await setup({ seller: structuredSeller });

    await expect(issue()).rejects.toMatchObject({
      response: { code: 'E_INVOICE_PREVIEW_STALE' },
    });
    expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
    expect(tx.invoice.create).not.toHaveBeenCalled();
  });

  it('stops when the snapshot does not add up to the deliveries', async () => {
    const { tx, issue } = await setup();
    prepareCollectiveInvoice.mockImplementation(async (_tx, input) =>
      prepared(input, ['194.00', '38.80', '232.81']),
    );

    await expect(issue()).rejects.toThrow('differs from its deliveries');
    expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
  });
});

describe("customer's order number on a collective invoice (AUT-4910)", () => {
  const demanding = recipientRow({ requires_order_number: true });

  beforeEach(() => {
    prepareCollectiveInvoice.mockReset();
    prepareCollectiveInvoice.mockImplementation(async (_tx, input) =>
      prepared(input),
    );
  });

  it('refuses without the number, before a number is taken', async () => {
    const { tx, issue } = await setup({ recipient: demanding });

    await expect(issue()).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_NUMBER_MISSING' },
    });
    expect(prepareCollectiveInvoice).not.toHaveBeenCalled();
    expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
  });

  it('refuses the reason of another role with 403', async () => {
    const { issue } = await setup({
      recipient: demanding,
      dto: { payerReferenceOverrideReason: 'Fax folgt' },
    });

    await expect(issue()).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_NUMBER_OVERRIDE_FORBIDDEN' },
    });
  });

  it('issues with the reason of an admin and audits each order', async () => {
    const { tx, issue } = await setup({
      recipient: demanding,
      role: 'ADMIN',
      dto: { payerReferenceOverrideReason: 'Fax folgt' },
    });

    await issue();

    const rows = tx.auditLog.createMany.mock.calls[0][0].data as Row[];
    expect(rows.map((row) => row.entity_id)).toEqual(['order-1', 'order-2']);
  });
});
