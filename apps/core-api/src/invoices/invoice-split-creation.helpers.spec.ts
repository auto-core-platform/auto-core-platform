import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  CostBearer,
  InvoiceStatus,
  Prisma,
  ShopSuppliesBase,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  buildCurrentDraftLines,
  executeCreateDraftInvoice,
  findUninvoicedBearers,
} from './invoice-split-creation.helpers.js';

const D = (value: number | string) => new Prisma.Decimal(value);

function lineItem(
  id: string,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    type: 'LABOR',
    description: `line ${id}`,
    quantity: D(1),
    unit_price: D(100),
    part_execution_status: null,
    catalog_item_id: null,
    cost_bearer: null,
    customer_share_pct: null,
    parts_reservations: [],
    ...over,
  };
}

function order(over: Record<string, unknown> = {}) {
  return {
    id: 'wo-1',
    site_id: 'site-1',
    status: WorkshopOrderStatus.COMPLETED,
    customer_id: 'cust-1',
    bill_to_customer_id: null,
    vehicle_id: 'veh-1',
    notes: null,
    invoices: [],
    vehicle: { make_brand_id: 7 },
    customer: { id: 'cust-1' },
    bill_to_customer: null,
    tasks: [
      {
        id: 't1',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        cost_bearer: CostBearer.CUSTOMER,
        warranty_claim_id: null,
        line_items: [lineItem('a1')],
      },
    ],
    ...over,
  };
}

type CreateData = {
  customer_id: string;
  cost_bearer: CostBearer;
  warranty_claim_id: string | null;
  total_net: Prisma.Decimal;
};

function setup(opts: {
  splitEnabled: boolean;
  order: ReturnType<typeof order>;
  payers?: Array<Record<string, unknown>>;
  shopSupplies?: boolean;
  /** Order line id to the claim whose claim lines hold it. */
  claimLines?: Record<string, string>;
  invoicePerClaim?: boolean;
}) {
  let seq = 0;
  const tx = {
    warrantyClaimLine: {
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: { workshop_task_line_item_id: { in: string[] } };
        }) =>
          where.workshop_task_line_item_id.in.flatMap((id) => {
            const claimId = opts.claimLines?.[id];
            return claimId
              ? [
                  {
                    workshop_task_line_item_id: id,
                    warranty_claim_id: claimId,
                    warranty_claim: { status: 'DRAFT' },
                  },
                ]
              : [];
          }),
      ),
    },
    warrantyBrandSetting: {
      findFirst: vi.fn().mockResolvedValue({
        config: { invoicePerClaim: opts.invoicePerClaim === true },
      }),
    },
    workshopEstimate: { findFirst: vi.fn().mockResolvedValue(null) },
    $queryRaw: vi.fn().mockResolvedValue([]),
    workshopOrder: { findFirst: vi.fn().mockResolvedValue(opts.order) },
    revenueGroup: { findMany: vi.fn().mockResolvedValue([]) },
    financeSettings: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ split_invoicing_enabled: opts.splitEnabled }),
    },
    site: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'site-1',
        legal_entity_id: 'le-1',
        legal_entity: opts.shopSupplies
          ? {
              shop_supplies_enabled: true,
              shop_supplies_percent: D(10),
              shop_supplies_base: ShopSuppliesBase.BOTH,
              shop_supplies_cap_net: null,
              shop_supplies_revenue_group: null,
            }
          : null,
      }),
    },
    legalEntity: { findFirst: vi.fn().mockResolvedValue(null) },
    costBearerPayer: {
      findMany: vi.fn().mockResolvedValue(
        // A payer of the fixture serves warranty and goodwill alike.
        (opts.payers ?? []).flatMap((payer) =>
          [CostBearer.WARRANTY, CostBearer.GOODWILL].map((cost_bearer) => ({
            cost_bearer,
            legal_entity_id: null,
            ...payer,
          })),
        ),
      ),
    },
    vehicleParty: { findMany: vi.fn().mockResolvedValue([]) },
    warrantyApprovalRequest: { findMany: vi.fn().mockResolvedValue([]) },
    customer: { findMany: vi.fn().mockResolvedValue([]) },
    invoice: {
      create: vi.fn(async ({ data }: { data: CreateData }) => ({
        id: `inv-${++seq}`,
        snapshot: null,
        ...data,
        items: [],
        customer: { id: data.customer_id },
        vehicle: null,
        workshop_order: null,
      })),
    },
  };
  const prisma = { $transaction: (cb: (t: typeof tx) => unknown) => cb(tx) };
  const run = () =>
    executeCreateDraftInvoice(prisma as never, 'tenant-1', 'site-1', {
      workshopOrderId: 'wo-1',
    });
  return { tx, run };
}

describe('executeCreateDraftInvoice split invoicing (AUT-640)', () => {
  const warrantyPayer = {
    brand_id: null,
    payer_customer_id: 'importer-1',
    labor_price_group: null,
  };

  it.each([
    [false, [['claim-1', 'claim-2']]],
    [true, [['claim-1'], ['claim-2']]],
  ])(
    'flag ON: two claims of one payer, one invoice per claim %s (AUT-4656)',
    async (invoicePerClaim, expected) => {
      const task = (id: string, lineId: string) => ({
        id,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        cost_bearer: CostBearer.WARRANTY,
        warranty_claim_id: null,
        line_items: [lineItem(lineId)],
      });
      const { tx, run } = setup({
        splitEnabled: true,
        order: order({ tasks: [task('t1', 'a1'), task('t2', 'b1')] }),
        payers: [warrantyPayer],
        claimLines: { a1: 'claim-1', b1: 'claim-2' },
        invoicePerClaim,
      });

      await run();

      const created = tx.invoice.create.mock.calls.map(
        ([arg]) =>
          arg.data as unknown as {
            warranty_claim_id: string | null;
            claim_group: string | null;
            items: { create: Array<{ warranty_claim_id: string }> };
          },
      );
      expect(
        created.map((c) => c.items.create.map((i) => i.warranty_claim_id)),
      ).toEqual(expected);
      expect(created.map((c) => [c.warranty_claim_id, c.claim_group])).toEqual(
        invoicePerClaim
          ? [
              ['claim-1', 'claim-1'],
              ['claim-2', 'claim-2'],
            ]
          : [[null, null]],
      );
    },
  );

  it('flag ON: customer + warranty + internal lines make 2 invoices and an internal summary', async () => {
    const wo = order({
      tasks: [
        {
          id: 't1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          cost_bearer: CostBearer.CUSTOMER,
          warranty_claim_id: null,
          line_items: [lineItem('a1')],
        },
        {
          id: 't2',
          createdAt: new Date('2026-01-02T00:00:00Z'),
          cost_bearer: CostBearer.WARRANTY,
          warranty_claim_id: 'claim-1',
          line_items: [lineItem('b1', { unit_price: D(60) })],
        },
        {
          id: 't3',
          createdAt: new Date('2026-01-03T00:00:00Z'),
          cost_bearer: CostBearer.INTERNAL,
          warranty_claim_id: null,
          line_items: [lineItem('c1', { unit_price: D(40) })],
        },
      ],
    });
    const { tx, run } = setup({
      splitEnabled: true,
      order: wo,
      payers: [warrantyPayer],
      claimLines: { b1: 'claim-1' },
    });

    const result = (await run()) as Awaited<ReturnType<typeof run>> & {
      invoices?: unknown[];
      internal_settlement?: unknown;
    };

    expect(tx.invoice.create).toHaveBeenCalledTimes(2);
    const [customerCall, warrantyCall] = tx.invoice.create.mock.calls.map(
      ([arg]) => arg.data,
    );
    expect(customerCall).toMatchObject({
      cost_bearer: CostBearer.CUSTOMER,
      customer_id: 'cust-1',
      status: InvoiceStatus.DRAFT,
    });
    expect(warrantyCall).toMatchObject({
      cost_bearer: CostBearer.WARRANTY,
      customer_id: 'importer-1',
      warranty_claim_id: 'claim-1',
    });
    expect(warrantyCall.total_net.toFixed(2)).toBe('60.00');
    expect(result.invoices).toHaveLength(2);
    expect(result.id).toBe('inv-1');
    expect(result.internal_settlement).toEqual({
      lineCount: 1,
      totalNet: '40.00',
    });
  });

  it('flag ON: goodwill 50/50 bills half to the customer and half to the payer', async () => {
    const wo = order({
      tasks: [
        {
          id: 't1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          cost_bearer: CostBearer.CUSTOMER,
          warranty_claim_id: null,
          line_items: [
            lineItem('g1', {
              cost_bearer: CostBearer.GOODWILL,
              customer_share_pct: D(50),
              quantity: D(2),
              unit_price: D(100),
            }),
          ],
        },
      ],
    });
    const { tx, run } = setup({
      splitEnabled: true,
      order: wo,
      payers: [warrantyPayer],
    });

    await run();

    const [customerCall, goodwillCall] = tx.invoice.create.mock.calls.map(
      ([arg]) => arg.data,
    );
    expect(customerCall.total_net.toFixed(2)).toBe('100.00');
    expect(goodwillCall.cost_bearer).toBe(CostBearer.GOODWILL);
    expect(goodwillCall.total_net.toFixed(2)).toBe('100.00');
  });

  it('flag ON: blocks when no payer is configured for warranty lines', async () => {
    const wo = order({
      tasks: [
        {
          id: 't1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          cost_bearer: CostBearer.WARRANTY,
          warranty_claim_id: null,
          line_items: [lineItem('b1')],
        },
      ],
    });
    const { run } = setup({ splitEnabled: true, order: wo, payers: [] });
    await expect(run()).rejects.toThrow(ConflictException);
  });

  it('flag ON: an order with only internal work creates no invoice', async () => {
    const wo = order({
      tasks: [
        {
          id: 't1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          cost_bearer: CostBearer.INTERNAL,
          warranty_claim_id: null,
          line_items: [lineItem('c1')],
        },
      ],
    });
    const { tx, run } = setup({ splitEnabled: true, order: wo });
    await expect(run()).rejects.toThrow(BadRequestException);
    expect(tx.invoice.create).not.toHaveBeenCalled();
  });

  it('flag ON: creates only the missing bearer when the customer invoice already exists', async () => {
    const wo = order({
      invoices: [
        {
          id: 'inv-old',
          invoice_number: null,
          status: InvoiceStatus.DRAFT,
          cost_bearer: CostBearer.CUSTOMER,
          customer_id: 'cust-1',
        },
      ],
      tasks: [
        {
          id: 't1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          cost_bearer: CostBearer.CUSTOMER,
          warranty_claim_id: null,
          line_items: [
            lineItem('a1'),
            lineItem('b1', { cost_bearer: CostBearer.WARRANTY }),
          ],
        },
      ],
    });
    const { tx, run } = setup({
      splitEnabled: true,
      order: wo,
      payers: [warrantyPayer],
    });
    await run();
    expect(tx.invoice.create).toHaveBeenCalledTimes(1);
    expect(tx.invoice.create.mock.calls[0][0].data.cost_bearer).toBe(
      CostBearer.WARRANTY,
    );
  });

  it('flag ON: refuses when every bearer already has an active invoice, a cancelled one keeps its group (never recycled)', async () => {
    const existing = {
      id: 'inv-old',
      invoice_number: 'RE-1',
      cost_bearer: CostBearer.CUSTOMER,
      customer_id: 'cust-1',
    };
    const active = setup({
      splitEnabled: true,
      order: order({
        invoices: [{ ...existing, status: InvoiceStatus.ISSUED }],
      }),
    });
    await expect(active.run()).rejects.toThrow('already invoiced');

    const cancelled = setup({
      splitEnabled: true,
      order: order({
        invoices: [{ ...existing, status: InvoiceStatus.CANCELLED }],
      }),
    });
    await expect(cancelled.run()).rejects.toThrow('already invoiced');
    expect(cancelled.tx.invoice.create).not.toHaveBeenCalled();
  });

  it('flag ON: shop supplies are charged on the customer group only, never for goodwill-only work', async () => {
    const goodwillOnly = order({
      tasks: [
        {
          id: 't1',
          createdAt: new Date('2026-01-01T00:00:00Z'),
          cost_bearer: CostBearer.GOODWILL,
          warranty_claim_id: null,
          line_items: [lineItem('g1')],
        },
      ],
    });
    const only = setup({
      splitEnabled: true,
      order: goodwillOnly,
      payers: [{ ...warrantyPayer, payer_customer_id: 'importer-1' }],
      shopSupplies: true,
    });
    await only.run();
    const bearers = only.tx.invoice.create.mock.calls.map(
      ([arg]) => arg.data.cost_bearer,
    );
    expect(bearers).toEqual([CostBearer.GOODWILL]);

    const mixed = setup({
      splitEnabled: true,
      order: order({
        tasks: [
          {
            id: 't1',
            createdAt: new Date('2026-01-01T00:00:00Z'),
            cost_bearer: CostBearer.CUSTOMER,
            warranty_claim_id: null,
            line_items: [lineItem('c1')],
          },
          {
            id: 't2',
            createdAt: new Date('2026-01-02T00:00:00Z'),
            cost_bearer: CostBearer.WARRANTY,
            warranty_claim_id: null,
            line_items: [lineItem('w1')],
          },
        ],
      }),
      payers: [warrantyPayer],
      shopSupplies: true,
    });
    await mixed.run();
    const [customerCall, warrantyCall] = mixed.tx.invoice.create.mock.calls.map(
      ([arg]) => arg.data,
    );
    // 100 net + 10 % shop supplies on the customer invoice; the warranty invoice has none.
    expect(customerCall.total_net.toFixed(2)).toBe('110.00');
    expect(warrantyCall.total_net.toFixed(2)).toBe('100.00');
  });

  it('flag ON: a changed bill-to or payer never invoices the same cost bearer twice', async () => {
    const existing = [
      {
        id: 'inv-c',
        invoice_number: null,
        status: InvoiceStatus.DRAFT,
        cost_bearer: CostBearer.CUSTOMER,
        customer_id: 'cust-1',
      },
    ];
    const { tx, run } = setup({
      splitEnabled: true,
      order: order({ invoices: existing, bill_to_customer_id: 'cust-2' }),
    });
    await expect(run()).rejects.toThrow('already invoiced');
    expect(tx.invoice.create).not.toHaveBeenCalled();

    // The warranty payer was reassigned after the warranty draft was made: still only one.
    const reassigned = setup({
      splitEnabled: true,
      order: order({
        invoices: [
          ...existing,
          {
            id: 'inv-w',
            invoice_number: null,
            status: InvoiceStatus.DRAFT,
            cost_bearer: CostBearer.WARRANTY,
            customer_id: 'importer-1',
          },
        ],
        tasks: [
          {
            id: 't2',
            createdAt: new Date('2026-01-02T00:00:00Z'),
            cost_bearer: CostBearer.WARRANTY,
            warranty_claim_id: null,
            line_items: [lineItem('w1')],
          },
        ],
      }),
      payers: [{ ...warrantyPayer, payer_customer_id: 'importer-2' }],
    });
    await expect(reassigned.run()).rejects.toThrow('already invoiced');
    expect(reassigned.tx.invoice.create).not.toHaveBeenCalled();
  });

  it.each([
    // [hours, shop price, customer share %, expected customer net, expected goodwill net]
    ['2', '100', '50', '100.00', '80.00'],
    ['1.5', '99.99', '33.33', '49.99', '80.00'],
  ])(
    'flag ON: a goodwill labor line with a share is billed at the shop price to the customer and at the payer rate to the goodwill payer (%s h x %s at %s %)',
    async (hours, price, share, customerNet, goodwillNet) => {
      const wo = order({
        tasks: [
          {
            id: 't1',
            createdAt: new Date('2026-01-01T00:00:00Z'),
            cost_bearer: CostBearer.GOODWILL,
            warranty_claim_id: null,
            line_items: [
              lineItem('g1', {
                quantity: D(hours),
                unit_price: D(price),
                customer_share_pct: D(share),
              }),
            ],
          },
        ],
      });
      const { tx, run } = setup({
        splitEnabled: true,
        order: wo,
        payers: [
          {
            ...warrantyPayer,
            labor_price_group: { hourly_rate: D(80), is_active: true },
          },
        ],
      });
      await run();
      const calls = tx.invoice.create.mock.calls.map(([arg]) => arg.data);
      expect(calls.map((c) => [c.cost_bearer, c.total_net.toFixed(2)])).toEqual(
        [
          [CostBearer.CUSTOMER, customerNet],
          [CostBearer.GOODWILL, goodwillNet],
        ],
      );
    },
  );

  it('flag OFF: exactly one customer invoice as before, no cost bearer columns written', async () => {
    const { tx, run } = setup({ splitEnabled: false, order: order() });
    const result = await run();
    expect(tx.invoice.create).toHaveBeenCalledTimes(1);
    const data = tx.invoice.create.mock.calls[0][0].data;
    expect(data).not.toHaveProperty('cost_bearer');
    expect(data.customer_id).toBe('cust-1');
    expect(result).not.toHaveProperty('invoices');
  });

  it('flag OFF: any existing invoice, even a cancelled one, still blocks', async () => {
    const { run } = setup({
      splitEnabled: false,
      order: order({
        invoices: [
          {
            id: 'inv-old',
            status: InvoiceStatus.CANCELLED,
            cost_bearer: CostBearer.CUSTOMER,
            customer_id: 'cust-1',
          },
        ],
      }),
    });
    await expect(run()).rejects.toThrow('already invoiced');
  });
});

describe('two payers of one cost bearer (AUT-4587)', () => {
  const manufacturer = {
    brand_id: null,
    payer_customer_id: 'maker-1',
    labor_price_group: null,
  };
  const insurerDraft = {
    id: 'inv-ins',
    invoice_number: null,
    status: InvoiceStatus.DRAFT,
    cost_bearer: CostBearer.WARRANTY,
    customer_id: 'insurer-1',
    items: [{ workshop_task_line_item_id: 'w1' }],
  };
  const warrantyTask = (id: string, lineId: string, payer?: string) => ({
    id,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    cost_bearer: CostBearer.WARRANTY,
    payer_customer_id: payer ?? null,
    warranty_claim_id: null,
    line_items: [lineItem(lineId)],
  });
  const twoTasks = (invoices: unknown[], insurerChosen = true) =>
    order({
      invoices,
      tasks: [
        warrantyTask('t1', 'w1', insurerChosen ? 'insurer-1' : undefined),
        warrantyTask('t2', 'w2'),
      ],
    });
  const splitParams = (wo: ReturnType<typeof order>) => ({
    order: wo as never,
    tenantId: 'tenant-1',
    orderSiteId: 'site-1',
    shopSupplies: null,
    tax: { defaults: {}, revenueGroups: new Map() } as never,
  });

  it('WHEN the draft of the proposed payer was discarded THEN it is created again', async () => {
    const { tx, run } = setup({
      splitEnabled: true,
      order: twoTasks([insurerDraft]),
      payers: [manufacturer],
    });
    await run();
    expect(
      tx.invoice.create.mock.calls.map(([arg]) => arg.data.customer_id),
    ).toEqual(['maker-1']);
  });

  it('WHEN the proposal changed after one invoice was issued THEN the issued lines are not missing', async () => {
    const issued = {
      ...insurerDraft,
      id: 'inv-old',
      status: InvoiceStatus.ISSUED,
      customer_id: 'maker-before',
    };
    const draft = {
      ...insurerDraft,
      items: [{ workshop_task_line_item_id: 'w2' }],
    };
    const wo = order({
      invoices: [issued, draft],
      tasks: [warrantyTask('t1', 'w1'), warrantyTask('t2', 'w2', 'insurer-1')],
    });
    const { tx } = setup({
      splitEnabled: true,
      order: wo,
      payers: [manufacturer],
    });
    await expect(
      findUninvoicedBearers(tx as never, splitParams(wo)),
    ).resolves.toEqual([]);
  });

  const issuedToMaker = {
    ...insurerDraft,
    id: 'inv-maker',
    status: InvoiceStatus.ISSUED,
    customer_id: 'maker-1',
  };

  it.each([
    ['the task was reset to the issued payer', undefined, 'maker-1', []],
    [
      'a warranty now proposes the other payer',
      'insurer-1',
      'insurer-1',
      ['insurer-1'],
    ],
  ])(
    'WHEN %s THEN the open task still gets an invoice',
    async (_case, chosen, expected, providers) => {
      const wo = order({
        invoices: [issuedToMaker],
        tasks: [warrantyTask('t1', 'w1'), warrantyTask('t2', 'w2', chosen)],
      });
      const { tx, run } = setup({
        splitEnabled: true,
        order: wo,
        payers: [manufacturer],
      });
      tx.vehicleParty.findMany.mockResolvedValue(
        providers.map((customer_id) => ({ customer_id })),
      );
      await run();
      expect(
        tx.invoice.create.mock.calls.map(([arg]) => [
          arg.data.customer_id,
          arg.data.total_net.toFixed(2),
        ]),
      ).toEqual([[expected, '100.00']]);
      await expect(
        findUninvoicedBearers(tx as never, splitParams(wo)),
      ).resolves.toEqual([CostBearer.WARRANTY]);
    },
  );

  it('WHEN an insurer warranty runs THEN the recall task is drafted to the brand payer and the other task to the insurer', async () => {
    const wo = order({
      tasks: [
        { ...warrantyTask('t1', 'w1'), from_recall: true },
        warrantyTask('t2', 'w2'),
      ],
    });
    const { tx, run } = setup({
      splitEnabled: true,
      order: wo,
      payers: [manufacturer],
    });
    tx.vehicleParty.findMany.mockResolvedValue([
      { customer_id: 'insurer-1' },
    ] as never);
    await run();
    expect(
      tx.invoice.create.mock.calls.map(([arg]) => [
        arg.data.customer_id,
        (
          arg.data as unknown as {
            items: { create: Array<{ workshop_task_line_item_id: string }> };
          }
        ).items.create.map((item) => item.workshop_task_line_item_id),
      ]),
    ).toEqual([
      ['maker-1', ['w1']],
      ['insurer-1', ['w2']],
    ]);
  });

  it.each([
    ['without a chosen payer', CostBearer.CUSTOMER, undefined, 'maker-1'],
    ['with a chosen payer', CostBearer.WARRANTY, 'chosen-1', 'chosen-1'],
  ])(
    'WHEN approved shares are applied while an insurer warranty runs, %s THEN the manufacturer share is not billed to the insurer',
    async (_name, taskBearer, chosen, expected) => {
      // "Apply shares" (AUT-4582) writes cost bearer and customer share on the line, not on the task.
      const task = warrantyTask('t1', 'w1', chosen);
      const wo = order({
        tasks: [
          {
            ...task,
            cost_bearer: taskBearer,
            line_items: task.line_items.map((line) => ({
              ...line,
              cost_bearer: CostBearer.GOODWILL,
              customer_share_pct: new Prisma.Decimal(30),
            })),
          },
        ],
      });
      const { tx, run } = setup({
        splitEnabled: true,
        order: wo,
        payers: [manufacturer],
      });
      tx.vehicleParty.findMany.mockResolvedValue([
        { customer_id: 'insurer-1' },
      ] as never);
      tx.warrantyApprovalRequest.findMany.mockResolvedValue([
        { planned_lines: [{ taskId: 't1' }], excluded_line_ids: [] },
      ] as never);
      await run();
      expect(
        tx.invoice.create.mock.calls.map(([arg]) => [
          arg.data.cost_bearer,
          arg.data.customer_id,
          arg.data.total_net.toFixed(2),
        ]),
      ).toEqual([
        [CostBearer.CUSTOMER, 'cust-1', '30.00'],
        [CostBearer.GOODWILL, expected, '70.00'],
      ]);
    },
  );

  it('WHEN the task no longer names the payer of the draft THEN the draft is refused', async () => {
    const wo = order({
      invoices: [insurerDraft],
      tasks: [warrantyTask('t1', 'w1')],
    });
    const { tx } = setup({
      splitEnabled: true,
      order: wo,
      payers: [manufacturer],
    });
    await expect(
      buildCurrentDraftLines(tx as never, {
        ...splitParams(wo),
        costBearer: CostBearer.WARRANTY,
        payerCustomerId: 'insurer-1',
        splitInvoicing: true,
        draftId: 'inv-ins',
      }),
    ).rejects.toMatchObject({
      response: { code: 'INVOICE_DRAFT_PAYER_CHANGED' },
    });
  });
});
