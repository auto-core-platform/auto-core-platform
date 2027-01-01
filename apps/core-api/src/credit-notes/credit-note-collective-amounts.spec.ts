import {
  collectiveDelivery,
  collectiveLine,
  prepareCollective,
} from '../invoices/collective/collective-invoice.spec.support.js';
import type { CollectiveInvoiceLine } from '../invoices/collective/collective-invoice.types.js';
import type { InvoiceSnapshotV2TaxBucket } from '../invoices/invoice-snapshot-v2.js';
import {
  creditStepByStep,
  d,
  type Step,
} from './credit-note-collective-amounts.spec.support.js';
import { withStructuredFacts } from './credit-note-e-invoice.js';
import {
  buildCreditNoteLineSnapshot,
  buildCreditNoteSnapshot,
} from './credit-note-snapshot.js';

const sumOf = (
  rows: readonly InvoiceSnapshotV2TaxBucket[],
  field: 'net' | 'tax' | 'gross',
) => rows.reduce((sum, row) => sum.add(row[field]), d(0)).toFixed(2);

const three = (net: string, discount: string) =>
  collectiveLine('a', '1', net, {
    quantity: d(3),
    unitPrice: d('5.00'),
    discountType: 'FLAT_AMOUNT',
    discountValue: d(discount),
  });

const penny = (id: string) => collectiveLine(id, '1', '0.33');

const free = collectiveLine('free', '1', '0.00', {
  unitPrice: d('5.00'),
  discountType: 'PERCENTAGE',
  discountValue: d('100'),
});

describe('credit notes of a collective invoice add up to it (AUT-4541)', () => {
  it.each<{
    name: string;
    lines: CollectiveInvoiceLine[];
    steps: Step[];
    gross: string[];
    country?: 'DE';
  }>([
    {
      name: 'three lines of 0.33, one by one',
      lines: [penny('a'), penny('b'), penny('c')],
      steps: [{ a: 1 }, { b: 1 }, { c: 1 }],
      gross: ['0.40', '0.40', '0.39'],
    },
    {
      name: 'three pieces for 10.00, credited 1 + 2',
      lines: [three('10.00', '5.00')],
      steps: [{ a: 1 }, { a: 2 }],
      gross: ['4.00', '8.00'],
    },
    {
      name: 'a flat discount after a return before billing',
      lines: [
        collectiveLine('a', '1', '6.67', {
          quantity: d(2),
          unitPrice: d('5.00'),
          discountType: 'FLAT_AMOUNT',
          discountValue: d('3.33'),
        }),
      ],
      steps: [{ a: 1 }, 'REST'],
      gross: ['4.01', '3.99'],
    },
    {
      name: 'two VAT rates',
      lines: [
        collectiveLine('a', '1', '10.03', {
          quantity: d(2),
          unitPrice: d('5.02'),
          discountType: 'FLAT_AMOUNT',
          discountValue: d('0.01'),
          taxRate: d(19),
        }),
        collectiveLine('b', '1', '0.33', { taxRate: d(16) }),
        collectiveLine('c', '1', '0.33', { taxRate: d(16) }),
      ],
      steps: [{ a: 1, b: 1 }, 'REST'],
      gross: ['6.35', '6.36'],
      country: 'DE',
    },
    {
      name: 'a free line, which is never credited',
      lines: [penny('a'), penny('b'), penny('c'), free],
      steps: [{ a: 1 }, 'REST'],
      gross: ['0.40', '0.79'],
    },
    {
      name: 'the rest as a billing error after the battery came back (cases 5 and 24)',
      lines: [
        collectiveLine('filters', '1', '50.00', {
          quantity: d(4),
          unitPrice: d('12.50'),
        }),
        collectiveLine('discs', '1', '144.00', {
          quantity: d(2),
          unitPrice: d('80.00'),
          discountType: 'PERCENTAGE',
          discountValue: d(10),
        }),
        collectiveLine('battery', '1', '120.00'),
      ],
      steps: [{ battery: 1 }, 'REST'],
      gross: ['144.00', '232.80'],
    },
  ])('$name', async ({ lines, steps, gross, country }) => {
    const { snapshot, buckets, grossPerStep } = await creditStepByStep(
      lines,
      steps,
      country ?? 'AT',
    );

    for (const { rate, net, tax, gross: total } of snapshot.tax_breakdown) {
      const credited = buckets.filter((bucket) => bucket.rate === rate);
      expect({
        rate,
        net: sumOf(credited, 'net'),
        tax: sumOf(credited, 'tax'),
        gross: sumOf(credited, 'gross'),
      }).toEqual({ rate, net, tax, gross: total });
    }
    expect(sumOf(buckets, 'gross')).toBe(snapshot.total_gross);
    expect(grossPerStep).toEqual(gross);
  });
});

describe('order numbers on a collective credit note (AUT-4910)', () => {
  async function credit(...itemIds: string[]) {
    const { snapshot: original } = await prepareCollective({
      deliveries: [
        collectiveDelivery('1', { customerOrderNumber: 'PO-1' }),
        collectiveDelivery('2', { customerOrderNumber: 'PO-2' }),
        collectiveDelivery('3'),
      ],
      lines: [
        collectiveLine('a', '1', '10.00'),
        collectiveLine('b', '2', '20.00'),
        collectiveLine('c', '3', '30.00'),
      ],
    });
    const day = new Date('2026-12-31T12:00:00.000Z');
    const note = buildCreditNoteSnapshot({
      originalSnapshot: original,
      originalInvoiceId: 'invoice-1',
      originalInvoiceNumber: 'RE-1',
      originalInvoiceDate: day,
      reason: 'Falscher Preis',
      creditDate: day,
      isFullCredit: false,
      lineSnapshots: itemIds.map((id) =>
        buildCreditNoteLineSnapshot({
          originalItemId: id,
          originalSnapshotItem: original.items.find((item) => item.id === id)!,
          quantity: d(1),
          net: d(10),
          tax: d(2),
          gross: d(12),
        }),
      ),
      committedAt: day,
    });
    return { original, note };
  }

  it('names the numbers of the credited delivery notes only', async () => {
    expect((await credit('b')).note.customer_order_number).toBe('PO-2');
    expect((await credit('a', 'b')).note.customer_order_number).toBe(
      'PO-1, PO-2',
    );
    expect((await credit('c')).note).not.toHaveProperty(
      'customer_order_number',
    );
  });

  it('leaves them to the delivery headings on a structured credit note', async () => {
    const { original, note } = await credit('b');

    const structured = withStructuredFacts(note, original);

    expect(structured).not.toHaveProperty('customer_order_number');
    expect(structured).toMatchObject({
      deliveries: [{ customer_order_number: 'PO-2' }],
    });
  });
});
