import { describe, expect, it } from '@jest/globals';
import { roundedLineNet } from '../../invoices/line-net.js';
import { blockedCustomersOf } from './collective-invoice-block.js';
import {
  discountShare,
  toCollectiveInput,
} from './collective-invoice-lines.js';
import { collectiveFingerprint } from './collective-invoice-fingerprint.js';
import {
  toCollectivePreview,
  toPreviewPart,
} from './collective-invoice-response.js';
import { loadCollectiveSource } from './collective-invoice-source.js';
import {
  d,
  deliveryRow,
  lineRow,
  recipientRow,
  SCOPE,
  sourceDb,
} from './collective-source.spec.support.js';

const load = (deliveries: object[], country: 'AT' | 'DE' = 'AT') =>
  loadCollectiveSource(
    sourceDb({ deliveries, country }) as unknown as Parameters<
      typeof loadCollectiveSource
    >[0],
    SCOPE,
  );

async function preview(lines: object[]) {
  const source = await load([deliveryRow({ lines })]);
  const [part] = source.parts;
  const input = toCollectiveInput(source, part, {
    id: 'invoice-1',
    issueDate: new Date('2026-12-01T10:00:00.000Z'),
  });
  return toPreviewPart(source, part, input, []);
}

describe('discount of an open quantity (AUT-4537)', () => {
  const share = (
    type: 'PERCENTAGE' | 'FLAT_AMOUNT' | null,
    value: string | null,
    openQuantity: number,
    openNet: string,
  ) => {
    const line = {
      unit_price: d('5.00'),
      line_discount_type: type,
      line_discount_value: value === null ? null : d(value),
      openQuantity: d(openQuantity),
      openNet: d(openNet),
    };
    const { discountType, discountValue } = discountShare(line);
    return {
      type: discountType,
      value: discountValue?.toFixed(2) ?? null,
      printedNet: roundedLineNet({
        quantity: line.openQuantity,
        unit_price: line.unit_price,
        line_discount_type: discountType,
        line_discount_value: discountValue,
      }).toFixed(2),
    };
  };

  it('has none', () => {
    expect(share(null, null, 2, '10.00')).toMatchObject({
      type: null,
      value: null,
    });
  });

  it('keeps a flat discount while nothing came back', () => {
    expect(share('FLAT_AMOUNT', '5.00', 3, '10.00')).toEqual({
      type: 'FLAT_AMOUNT',
      value: '5.00',
      printedNet: '10.00',
    });
  });

  it('keeps only the share of a flat discount after a return (case 7)', () => {
    expect(share('FLAT_AMOUNT', '5.00', 2, '6.67')).toEqual({
      type: 'FLAT_AMOUNT',
      value: '3.33',
      printedNet: '6.67',
    });
  });

  it('keeps a percentage', () => {
    expect(share('PERCENTAGE', '10.00', 1, '4.50')).toMatchObject({
      type: 'PERCENTAGE',
      value: '10.00',
    });
  });
});

describe('unit of a collective invoice line (AUT-4542)', () => {
  it('is hours for labour, and stays open for a fee', async () => {
    const source = await load([
      deliveryRow({
        lines: [
          lineRow(),
          lineRow({ id: 'labour', unit: null, is_labor: true }),
          lineRow({ id: 'fee', unit: null }),
        ],
      }),
    ]);
    const { lines } = toCollectiveInput(source, source.parts[0], {
      id: 'invoice-1',
      issueDate: new Date('2026-12-01T10:00:00.000Z'),
    });

    expect(lines.map((line) => line.unit)).toEqual(['Stk', 'h', null]);
  });
});

describe('preview of a collective invoice (AUT-4537)', () => {
  it('works the VAT out once per rate, not per line (case 6)', async () => {
    const cheap = (id: string) =>
      lineRow({
        id,
        quantity: d(1),
        unit_price: d('0.33'),
        net_amount: d('0.33'),
      });

    expect(await preview(['a', 'b', 'c'].map(cheap))).toMatchObject({
      total_net: '0.99',
      total_tax: '0.20',
      total_gross: '1.19',
      vat: [{ rate: '20.00', net: '0.99', tax: '0.20' }],
    });
  });

  it('shows the open net after a return (case 7)', async () => {
    const part = await preview([
      lineRow({
        quantity: d(3),
        unit_price: d('5.00'),
        line_discount_type: 'FLAT_AMOUNT',
        line_discount_value: d('5.00'),
        net_amount: d('10.00'),
        returns: [{ quantity: d(1) }],
      }),
    ]);

    expect(part.deliveries[0].lines[0]).toMatchObject({
      quantity: '2.000',
      net_amount: '6.67',
      line_discount_value: '3.33',
    });
    expect(part.total_net).toBe('6.67');
  });

  it('keeps two VAT rates apart (case 14)', async () => {
    const at = (rate: number) =>
      lineRow({ id: `rate-${rate}`, net_amount: d(100), tax_rate: d(rate) });

    expect(await preview([at(19), at(16)])).toMatchObject({
      total_net: '200.00',
      total_tax: '35.00',
      total_gross: '235.00',
      vat: [
        { rate: '16.00', net: '100.00', tax: '16.00' },
        { rate: '19.00', net: '100.00', tax: '19.00' },
      ],
    });
  });

  it('names the ordering customer only when somebody else is billed', async () => {
    const driver = recipientRow({
      id: 'customer-2',
      type: 'PRIVATE',
      company_name: null,
      first_name: 'Anna',
      last_name: 'Fahrer',
      block_level: 'INVOICING',
      block_reason: 'Zahlungsverzug',
    });
    const source = await load([
      deliveryRow(),
      deliveryRow({ id: 'delivery-2', customer: driver }),
      deliveryRow({ id: 'delivery-3', customer: driver }),
    ]);
    const [part] = source.parts;
    const input = toCollectiveInput(source, part, {
      id: 'invoice-1',
      issueDate: new Date('2026-12-01T10:00:00.000Z'),
    });

    expect(
      input.deliveries.map((row) => row.orderingCustomer?.last_name),
    ).toEqual([undefined, 'Fahrer', 'Fahrer']);
    const shown = toPreviewPart(source, part, input, [
      {
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        lineNumber: '2',
        taxRate: '20.00',
      },
      { code: 'CUSTOMER_IDENTITY_INCOMPLETE', missingFields: ['address_zip'] },
    ]);
    expect(shown.deliveries.map((row) => row.ordering_customer_name)).toEqual([
      null,
      'Anna Fahrer',
      'Anna Fahrer',
    ]);
    expect(shown.blocked_customers).toEqual([
      {
        id: 'customer-2',
        name: 'Anna Fahrer',
        block_level: 'INVOICING',
        block_reason: 'Zahlungsverzug',
      },
    ]);
    expect(shown.problems).toEqual([
      {
        code: 'ACCOUNTING_MAPPING_INCOMPLETE',
        line_number: '2',
        tax_rate: '20.00',
      },
      { code: 'CUSTOMER_IDENTITY_INCOMPLETE', missing_fields: ['address_zip'] },
    ]);
    expect(blockedCustomersOf(source.recipient, part.deliveries)).toHaveLength(
      1,
    );
  });

  it('knows whether the month is over at the site', async () => {
    const source = await load([deliveryRow()]);
    const finished = (now: string) =>
      toCollectivePreview(source, [], new Date(now)).month_finished;

    expect(finished('2026-11-30T22:59:00.000Z')).toBe(false);
    // Midnight in Vienna.
    expect(finished('2026-11-30T23:00:00.000Z')).toBe(true);
  });

  // The months change at midnight in Vienna, one hour before UTC.
  it.each([
    ['AT', '2026-12-10T10:00:00.000Z', false],
    ['AT', '2026-12-31T22:59:00.000Z', false],
    ['AT', '2026-12-31T23:00:00.000Z', true],
    ['DE', '2026-11-30T22:59:00.000Z', false],
    ['DE', '2026-11-30T23:00:00.000Z', true],
    ['DE', '2027-01-10T10:00:00.000Z', true],
  ] as const)(
    '%s: warns about the VAT of November at %s: %s',
    async (country, now, warns) => {
      const source = await load([deliveryRow()], country);

      expect(
        toCollectivePreview(source, [], new Date(now))
          .vat_may_belong_to_old_month,
      ).toBe(warns);
    },
  );
});

describe("customer's order number in the collective preview (AUT-4910)", () => {
  const order = (payerNumber: string | null) => ({
    order_number: 'SO-2026-001',
    payer_order_number: payerNumber,
  });

  async function shown(numbers: (string | null)[], requires: boolean) {
    const deliveries = numbers.map((number, index) =>
      deliveryRow({
        id: `delivery-${index}`,
        sales_order: order(number),
        lines: [lineRow({ id: `line-${index}` })],
      }),
    );
    const source = await loadCollectiveSource(
      sourceDb({
        deliveries,
        recipient: recipientRow({ requires_order_number: requires }),
      }) as never,
      SCOPE,
    );
    const [part] = source.parts;
    const input = toCollectiveInput(source, part, {
      id: 'invoice-1',
      issueDate: new Date('2026-12-01T10:00:00.000Z'),
    });
    return {
      source,
      input,
      preview: toPreviewPart(source, part, input, []),
    };
  }

  it('names the number per delivery note and hands it to the snapshot', async () => {
    const { preview, input } = await shown(['PO-1', null], true);

    expect(preview.deliveries.map((row) => row.customer_order_number)).toEqual([
      'PO-1',
      null,
    ]);
    expect(input.deliveries.map((row) => row.customerOrderNumber)).toEqual([
      'PO-1',
      undefined,
    ]);
    expect(preview.missing_order_number).toBe(true);
  });

  it.each([
    ['every delivery has one', ['PO-1', 'PO-2'], true],
    ['the recipient has no mark', [null, null], false],
  ])('does not report one missing when %s', async (_name, numbers, mark) => {
    const { preview } = await shown(numbers, mark);

    expect(preview.missing_order_number).toBe(false);
  });

  it('changes the fingerprint only when a number exists', async () => {
    const { source } = await shown([null], false);
    const { deliveries } = source.parts[0];
    const print = (salesOrder?: ReturnType<typeof order>) =>
      collectiveFingerprint(
        SCOPE,
        source.recipient,
        deliveries.map(({ sales_order: _stored, ...delivery }) => ({
          ...delivery,
          sales_order: salesOrder,
        })),
      );

    expect(print(order(null))).toBe(print());
    expect(print(order('PO-1'))).not.toBe(print());
    expect(print(order('PO-2'))).not.toBe(print(order('PO-1')));
  });
});
