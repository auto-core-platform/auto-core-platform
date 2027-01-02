import { describe, expect, it } from 'vitest';
import {
  InvoiceLineKind,
  LegalEntityCountry,
  Prisma,
  WorkshopLineItemType,
} from '@prisma/client';
import {
  restoreCoreLines,
  syncTaskCoreLines,
} from './purchase-replacement.core-lines.js';
import { moveWorkshopDemand } from './purchase-replacement.demand.js';
import { emptySnapshot } from './purchase-replacement.snapshot.js';

const d = (value: string | number) => new Prisma.Decimal(value);

type Row = Record<string, any>;

const ARTICLES: Record<string, Row> = {
  plain: { is_exchange_part: false, core_charge_net: null },
  exchange: { is_exchange_part: true, core_charge_net: d(50) },
  other: { is_exchange_part: true, core_charge_net: d(80) },
};

/** The line table in memory, with the few filters the code under test uses. */
function fakeDb(lines: Row[]) {
  let nextId = 1;
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([column, expected]) => {
      if (column === 'catalog_item') {
        return ARTICLES[row.catalog_item_id]?.is_exchange_part === true;
      }
      if (expected && typeof expected === 'object') {
        return 'in' in expected
          ? expected.in.includes(row[column])
          : row[column] !== expected.not;
      }
      return (row[column] ?? null) === expected;
    });
  const workshopTaskLineItem = {
    findMany: async ({ where }: { where: Row }) =>
      lines
        .filter((row) => matches(row, where))
        .map((row) => ({
          ...row,
          catalog_item: ARTICLES[row.catalog_item_id],
          workshop_task: { workshop_order: { site_id: 'site-1' } },
          linked_line: lines.find((other) => other.id === row.linked_line_id),
        })),
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      for (const row of lines.filter((r) => matches(r, where))) {
        Object.assign(row, data);
      }
      return { count: 1 };
    },
    deleteMany: async ({ where }: { where: Row }) => {
      for (const row of lines.filter((r) => matches(r, where))) {
        lines.splice(lines.indexOf(row), 1);
      }
    },
    create: async ({ data }: { data: Row }) => {
      const row = { id: `new-${nextId++}`, ...data };
      lines.push(row);
      return row;
    },
  };
  const none = { findFirst: async () => null, findMany: async () => [] };
  return {
    workshopTaskLineItem,
    workshopTask: { updateMany: async () => ({ count: 1 }) },
    partsReservation: { updateMany: async () => ({ count: 1 }) },
    workshopEstimateVersion: none,
    invoiceItem: none,
    invoice: none,
    site: {
      findFirst: async () => ({
        legal_entity: { country_iso: LegalEntityCountry.DE },
      }),
    },
  };
}

function partLine(article: string, extra: Row = {}): Row {
  return {
    id: 'part-1',
    tenant_id: 'tenant-1',
    workshop_task_id: 'task-1',
    type: WorkshopLineItemType.PART,
    catalog_item_id: article,
    item_no: article,
    description: article,
    quantity: d(1),
    unit_price: d(100),
    gross_unit_price: null,
    tax_rate: d(19),
    tax_reason: null,
    cost_bearer: null,
    customer_share_pct: null,
    part_execution_status: 'PENDING_PICK',
    line_kind: null,
    core_value_net: null,
    linked_line_id: null,
    ...extra,
  };
}

const exchangeLines = () => [
  partLine('exchange', {
    line_kind: InvoiceLineKind.PART_EXCHANGE,
    core_value_net: d(90),
  }),
  {
    ...partLine('exchange'),
    id: 'core-1',
    type: WorkshopLineItemType.FEE,
    catalog_item_id: null,
    unit_price: d(50),
    line_kind: InvoiceLineKind.CORE_CHARGE,
    linked_line_id: 'part-1',
  },
];

/** Replaces all units of the job line by `article`, as a confirmed supplier replacement does. */
async function replaceWith(lines: Row[], article: string) {
  const tx = fakeDb(lines);
  const snapshot = emptySnapshot();
  const source = {
    ...lines[0],
    workshop_task: { workshop_order_id: 'order-1' },
  };
  await moveWorkshopDemand(
    {
      tx: tx as never,
      tenantId: 'tenant-1',
      siteId: 'site-1',
      snapshot,
      parts: [
        {
          orderLineId: 'po-2',
          quantity: d(1),
          article: {
            id: article,
            sku: article,
            name: article,
            retail_price: d(100),
          },
        },
      ],
    },
    [
      {
        sku: 'old',
        units: d(1),
        item: {
          parts_reservation: {
            id: 'res-1',
            status: 'ORDERED',
            detached_at: null,
            quantity: d(1),
            quantity_received: d(0),
            purchase_order_item_id: 'po-1',
            workshop_task_line_item: source,
          },
        } as never,
      },
    ],
  );
  return { tx, snapshot };
}

const summary = (lines: Row[]) =>
  lines.map((line) => [line.line_kind, Number(line.unit_price)]);

describe('AUT-644 replacing a whole job line', () => {
  it('gives an exchange part that replaces an ordinary one its core charge', async () => {
    const lines = [partLine('plain')];

    await replaceWith(lines, 'exchange');

    expect(summary(lines)).toEqual([
      [InvoiceLineKind.PART_EXCHANGE, 100],
      [InvoiceLineKind.CORE_CHARGE, 50],
    ]);
  });

  it('drops kind, core value and deposit when an ordinary part takes over', async () => {
    const lines = exchangeLines();

    await replaceWith(lines, 'plain');

    expect(summary(lines)).toEqual([[null, 100]]);
    expect(lines[0].core_value_net).toBeNull();
  });

  it('charges the deposit of the new exchange part', async () => {
    const lines = exchangeLines();

    await replaceWith(lines, 'other');

    expect(summary(lines)).toEqual([
      [InvoiceLineKind.PART_EXCHANGE, 100],
      [InvoiceLineKind.CORE_CHARGE, 80],
    ]);
  });

  it('brings the old core lines back on undo', async () => {
    const lines = exchangeLines();
    const { tx, snapshot } = await replaceWith(lines, 'other');
    const stored = JSON.parse(JSON.stringify(snapshot));

    // What the undo does: the stored values onto the job line, then the core lines.
    Object.assign(lines[0], stored.workshopLines[0].before);
    await restoreCoreLines(tx as never, 'tenant-1', stored);

    expect(lines[0]).toMatchObject({
      catalog_item_id: 'exchange',
      line_kind: InvoiceLineKind.PART_EXCHANGE,
      core_value_net: '90',
    });
    expect(lines.slice(1)).toEqual([
      expect.objectContaining({
        id: 'core-1',
        tenant_id: 'tenant-1',
        linked_line_id: 'part-1',
        unit_price: '50',
      }),
    ]);
  });

  it('puts the deposit back on the quantity the undo restores', async () => {
    const lines = exchangeLines();
    lines[0].quantity = d(4);
    lines[1].quantity = d(3);

    await syncTaskCoreLines(fakeDb(lines) as never, 'tenant-1', ['task-1']);

    expect(lines[1].quantity).toEqual(d(4));
  });
});
