import { describe, expect, it, vi } from 'vitest';
import {
  InvoiceLineKind,
  LegalEntityCountry,
  Prisma,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  linkedLineData,
  proposeCoreLines,
  proposedCoreLine,
  syncLinkedCoreLines,
  withoutOrphanedCoreLines,
  withoutLinesOfCancelledParts,
  type CorePartMaster,
} from './workshop-core-lines.js';

const d = (value: string | number) => new Prisma.Decimal(value);

const parent = {
  id: 'part-1',
  workshop_task_id: 'task-1',
  item_no: 'ALT-1',
  quantity: d(2),
  tax_rate: d(20),
  tax_reason: null,
  cost_bearer: null,
};

const part = (overrides: Partial<CorePartMaster>): CorePartMaster => ({
  is_exchange_part: false,
  core_charge_net: null,
  ...overrides,
});

const proposalFor = (
  country: LegalEntityCountry,
  overrides: Partial<CorePartMaster>,
) => proposedCoreLine(country, parent, part(overrides));

describe('AUT-644 proposed core lines', () => {
  it.each([
    [LegalEntityCountry.AT, 'Altteilpfand / Kaution Altteil'],
    [LegalEntityCountry.DE, 'Altteilpfand'],
  ])('%s: an exchange part gets a linked core charge', (country, text) => {
    expect(
      proposalFor(country, {
        is_exchange_part: true,
        core_charge_net: d('50.00'),
      }),
    ).toMatchObject({
      kind: InvoiceLineKind.CORE_CHARGE,
      description: text,
      quantity: parent.quantity,
    });
  });

  it('AT: the core charge line takes the 20 % of its part, never a VAT-free line', () => {
    const proposal = proposalFor(LegalEntityCountry.AT, {
      is_exchange_part: true,
      core_charge_net: d('50.00'),
    })!;

    expect(linkedLineData('tenant-1', parent, proposal)).toMatchObject({
      tenant_id: 'tenant-1',
      linked_line_id: 'part-1',
      tax_rate: parent.tax_rate,
    });
  });

  it('never adds a battery deposit on its own: it is due only when no old battery comes back', () => {
    expect(proposalFor(LegalEntityCountry.AT, {})).toBeNull();
    expect(proposalFor(LegalEntityCountry.DE, {})).toBeNull();
    expect(
      proposalFor(LegalEntityCountry.DE, { is_exchange_part: true }),
    ).toBeNull();
  });

  it('drops the lines of a cancelled part', () => {
    const lines = [
      {
        id: 'part-1',
        part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
      },
      { id: 'core-1', linked_line_id: 'part-1' },
      { id: 'part-2' },
    ];

    expect(withoutLinesOfCancelledParts(lines).map((l) => l.id)).toEqual([
      'part-1',
      'part-2',
    ]);
  });
});

describe('AUT-644 writing core lines', () => {
  const fakeTx = (lines: object[]) => {
    const workshopTaskLineItem = {
      findMany: vi.fn(async () => lines),
      updateMany: vi.fn(async () => ({ count: 1 })),
      create: vi.fn(async () => ({})),
    };
    const site = {
      findFirst: vi.fn(async () => ({
        legal_entity: { country_iso: LegalEntityCountry.AT },
      })),
    };
    return { workshopTaskLineItem, site };
  };

  it('marks a newly linked exchange part and stores its charge at the part rate', async () => {
    const tx = fakeTx([
      {
        ...parent,
        catalog_item: {
          is_exchange_part: true,
          core_charge_net: d('50.00'),
        },
        workshop_task: { workshop_order: { site_id: 'site-1' } },
      },
    ]);

    await proposeCoreLines(tx as never, {
      tenantId: 'tenant-1',
      lineIds: ['part-1'],
    });

    expect(tx.workshopTaskLineItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          line_kind: null,
        }),
      }),
    );
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'part-1', tenant_id: 'tenant-1' },
      data: { line_kind: InvoiceLineKind.PART_EXCHANGE },
    });
    expect(tx.workshopTaskLineItem.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        line_kind: InvoiceLineKind.CORE_CHARGE,
        linked_line_id: 'part-1',
        quantity: parent.quantity,
        unit_price: d('50.00'),
        tax_rate: parent.tax_rate,
      }),
    });
  });

  it('keeps a deposit on the quantity, rate, payer and goodwill share of its part', async () => {
    const tx = fakeTx([
      {
        id: 'core-1',
        line_kind: InvoiceLineKind.CORE_CHARGE,
        tax_rate: d(20),
        linked_line: {
          ...parent,
          quantity: d(3),
          customer_share_pct: d(40),
        },
      },
    ]);

    await syncLinkedCoreLines(tx as never, 'tenant-1', 'task-1');

    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'core-1', tenant_id: 'tenant-1' },
      data: expect.objectContaining({
        quantity: d(3),
        tax_rate: parent.tax_rate,
        customer_share_pct: d(40),
      }),
    });
  });

  it.each([
    [
      WorkshopPartLineExecutionStatus.CANCELLED,
      WorkshopPartLineExecutionStatus.CANCELLED,
    ],
    [WorkshopPartLineExecutionStatus.PENDING_PICK, null],
  ])(
    'gives the deposit of a %s part the state %s',
    async (partState, state) => {
      const tx = fakeTx([
        {
          id: 'core-1',
          line_kind: InvoiceLineKind.CORE_CHARGE,
          tax_rate: d(20),
          linked_line: { ...parent, part_execution_status: partState },
        },
      ]);

      await syncLinkedCoreLines(tx as never, 'tenant-1', 'task-1');

      expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'core-1', tenant_id: 'tenant-1' },
        data: expect.objectContaining({ part_execution_status: state }),
      });
    },
  );

  it('drops the submitted core line of a removed part', () => {
    const existing = [
      { id: 'part-1' },
      { id: 'core-1', linked_line_id: 'part-1' },
    ];

    expect(
      withoutOrphanedCoreLines(existing, ['core-1'], [{ id: 'core-1' }, {}]),
    ).toEqual([{}]);
  });
});
