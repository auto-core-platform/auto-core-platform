import { describe, expect, it } from 'vitest';
import { InvoiceLineKind, LegalEntityCountry, Prisma } from '@prisma/client';
import {
  deriveDraftCoreLines,
  ownDraftLines,
  type DraftOrderLine,
} from './sales-core-draft-lines.js';
import { takeStoredLines } from './invoice-line-items.helpers.js';
import type { ExistingDraftItemDiscountSource } from './invoice-line-items.helpers.js';

const money = (value: number) => new Prisma.Decimal(value);

const orderLine = (
  id: string,
  article: string,
  extra: Partial<DraftOrderLine> = {},
): DraftOrderLine => ({
  id,
  catalog_item_id: article,
  line_kind: null,
  core_charge_unit_net: null,
  core_charge_removed: false,
  deposit_unit_net: null,
  returned_core_quantity: null,
  catalog_item: { is_starter_battery: false, retail_price: money(100) },
  ...extra,
});
/** Three batteries with one old one back, and an exchange part with a core charge of 50. */
const ORDER = [
  orderLine('o-battery', 'battery', {
    returned_core_quantity: money(1),
    catalog_item: { is_starter_battery: true, retail_price: money(100) },
  }),
  orderLine('o-exchange', 'exchange', {
    line_kind: InvoiceLineKind.PART_EXCHANGE,
    core_charge_unit_net: money(50),
  }),
];

type Sent = {
  id?: string;
  catalogItemId?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
};
const sent = (article: string, extra: Partial<Sent> = {}): Sent => ({
  id: article,
  catalogItemId: article,
  description: article,
  quantity: article === 'battery' ? 3 : 1,
  unitPrice: 100,
  taxRate: 19,
  ...extra,
});
const BOTH = [sent('battery'), sent('exchange')];

type Context = { country?: LegalEntityCountry; flatRateFarmer?: boolean };

/** One save on top of the stored lines; returns the new stored lines. */
function save(
  items: Sent[],
  stored: ExistingDraftItemDiscountSource[],
  context: Context = {},
  order: DraftOrderLine[] = ORDER,
): ExistingDraftItemDiscountSource[] {
  const own = ownDraftLines(items, stored);
  const taken = takeStoredLines(own.sent, [...own.matchable]);
  const priced = own.sent.map((item, index) => ({
    ...item,
    storedLine: taken[index],
  }));
  return deriveDraftCoreLines(priced, stored, order, {
    country: LegalEntityCountry.DE,
    flatRateFarmer: false,
    ...context,
  }).map((line) => ({
    ...line.core,
    catalog_item_id: line.catalogItemId ?? null,
    description: line.description,
    quantity: new Prisma.Decimal(line.quantity),
    unit_price: new Prisma.Decimal(line.unitPrice),
    tax_rate: new Prisma.Decimal(line.taxRate),
  }));
}

const shown = (lines: ExistingDraftItemDiscountSource[]) =>
  lines.map(
    (line) =>
      `${line.line_kind ?? line.description} ${Number(line.quantity)}x${Number(line.unit_price)} @${Number(line.tax_rate)}`,
  );

/** What the order line says for both parts. */
const DERIVED = [
  'battery 3x100 @19',
  'BATTERY_DEPOSIT 2x6.3 @19',
  'PART_EXCHANGE 1x100 @19',
  'ALTTEIL_VAT 1x0 @19',
  'CORE_CHARGE 1x50 @19',
];

describe('deriveDraftCoreLines (AUT-4908)', () => {
  const first = () => save(BOTH, save(BOTH, []));

  it('derives the same lines with the same ids on every save', () => {
    const stored = first();
    expect(shown(stored)).toEqual(DERIVED);
    expect(save(BOTH, stored).map((line) => line.id)).toEqual(
      stored.map((line) => line.id),
    );
  });

  it('brings the deposit back after the quantity fell below the returned batteries', () => {
    const one = save([sent('battery', { quantity: 1 })], first());
    expect(shown(one)).toEqual(['battery 1x100 @19']);
    expect(shown(save(BOTH, one))).toEqual(DERIVED);
  });

  it('follows the VAT rate and comes back with it; the German deposit keeps 19', () => {
    const other = save(
      [sent('battery', { taxRate: 7 }), sent('exchange', { taxRate: 7 })],
      first(),
    );
    expect(shown(other)).toEqual([
      'battery 3x100 @7',
      'BATTERY_DEPOSIT 2x6.3 @19',
      'PART_EXCHANGE 1x100 @7',
      'CORE_CHARGE 1x50 @7',
    ]);
    expect(shown(save(BOTH, other))).toEqual(DERIVED);
  });

  it('drops the lines of a swapped part and brings them back with it', () => {
    const swapped = save(
      [sent('battery', { catalogItemId: 'oil' }), sent('exchange')],
      first(),
    );
    expect(shown(swapped)).toEqual(['battery 3x100 @19', ...DERIVED.slice(2)]);
    expect(shown(save(BOTH, swapped))).toEqual(DERIVED);
  });

  it('gives a part that was removed and added again its lines again', () => {
    const removed = save([sent('exchange')], first());
    expect(shown(removed)).toEqual(DERIVED.slice(2));
    const again = save(
      [sent('exchange'), sent('battery', { id: undefined })],
      removed,
    );
    expect(shown(again)).toEqual([...DERIVED.slice(2), ...DERIVED.slice(0, 2)]);
  });

  it('bills the answer of the order once when the part is entered twice', () => {
    const twice = save(
      [...BOTH, sent('exchange', { id: undefined, description: 'second' })],
      first(),
    );
    expect(shown(twice)).toEqual([...DERIVED, 'second 1x100 @19']);
  });

  it('keeps each answer with its line when the first of two equal parts goes', () => {
    const order = [
      ORDER[0],
      orderLine('o-second', 'battery', {
        returned_core_quantity: money(3),
        catalog_item: ORDER[0].catalog_item,
      }),
    ];
    const items = [sent('battery'), sent('battery', { id: 'second' })];
    const created = save(items, [], {}, order);
    const [one, , two] = created;
    const kept = save([sent('battery', { id: two.id })], created, {}, order);
    expect(one.sales_order_item_id).toBe('o-battery');
    expect(shown(kept)).toEqual(['battery 3x100 @19']);
  });

  it('follows the payer: no old-part VAT for a flat-rate farmer, back with another payer', () => {
    const farmer = save(BOTH, first(), { flatRateFarmer: true });
    expect(shown(farmer)).not.toContain('ALTTEIL_VAT 1x0 @19');
    expect(shown(save(BOTH, farmer))).toEqual(DERIVED);
  });

  it('ignores what is sent for a linked line, also under a new name', () => {
    const stored = first();
    const renamed = sent('battery', {
      id: stored[1].id,
      catalogItemId: undefined,
      description: 'Batteriepfand 70 Ah',
    });
    expect(shown(save([...BOTH, renamed], stored))).toEqual(DERIVED);
  });

  it('bills a typed Austrian deposit per unit at the rate of the part', () => {
    const order = [
      orderLine('o-battery', 'battery', {
        deposit_unit_net: money(5),
        catalog_item: ORDER[0].catalog_item,
      }),
    ];
    expect(
      shown(
        save(
          [sent('battery', { taxRate: 20 })],
          [],
          { country: LegalEntityCountry.AT },
          order,
        ),
      ),
    ).toEqual(['battery 3x100 @20', 'BATTERY_DEPOSIT 3x5 @20']);
  });

  it('gives a line without an id none of the line that is named', () => {
    const order = [
      ORDER[0],
      orderLine('o-second', 'battery', {
        returned_core_quantity: money(3),
        catalog_item: ORDER[0].catalog_item,
      }),
    ];
    const created = save(
      [sent('battery'), sent('battery', { id: 'second' })],
      [],
      {},
      order,
    );
    const ids = created.filter((line) => !line.linked_line_id);
    const kept = save(
      [sent('battery', { id: undefined }), sent('battery', { id: ids[0].id })],
      created,
      {},
      order,
    );
    const named = kept.find((line) => line.id === ids[0].id);
    expect(named?.sales_order_item_id).toBe('o-battery');
  });

  it('does not bill a charge twice when an old page sends it back without ids', () => {
    const stored = first();
    const echoed = [
      sent('battery', { id: undefined }),
      sent('exchange', { id: undefined }),
      ...stored
        .filter((line) => line.linked_line_id)
        .map((line) => ({
          description: String(line.description),
          quantity: Number(line.quantity),
          unitPrice: Number(line.unit_price),
          taxRate: Number(line.tax_rate),
        })),
    ];
    expect(shown(save(echoed, stored))).toEqual(DERIVED);
  });

  it('puts no discount on a linked line, also when the stored one has one', () => {
    const lines = deriveDraftCoreLines([sent('exchange')], first(), ORDER, {
      country: LegalEntityCountry.DE,
      flatRateFarmer: false,
    });
    expect(
      lines
        .filter((line) => line.core?.linked_line_id)
        .map((line) => line.lineDiscountType),
    ).toEqual([null, null]);
  });
});
