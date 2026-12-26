import {
  InvoiceLineKind,
  LegalEntityCountry,
  Prisma,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  linkedLineData,
  proposedCoreLine,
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
  is_starter_battery: false,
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

  it('DE: a starter battery gets the EUR 7.50 gross deposit at 19 %', () => {
    const proposal = proposalFor(LegalEntityCountry.DE, {
      is_starter_battery: true,
    })!;

    expect(proposal.kind).toBe(InvoiceLineKind.BATTERY_DEPOSIT);
    expect(proposal.unitPrice.mul(1.19).toFixed(2)).toBe('7.50');
  });

  it('proposes nothing for an AT battery or an ordinary part', () => {
    expect(
      proposalFor(LegalEntityCountry.AT, { is_starter_battery: true }),
    ).toBeNull();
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
