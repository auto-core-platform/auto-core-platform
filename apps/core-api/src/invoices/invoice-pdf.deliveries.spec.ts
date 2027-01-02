import { beforeAll, describe, expect, it } from 'vitest';
import {
  installTypst,
  inspectPdf,
} from '../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import {
  collectiveDelivery,
  collectiveLine,
  collectiveRecipient,
  prepareCollective,
  returnedPennyLine,
} from './collective/collective-invoice.spec.support.js';
import type { CollectiveInvoiceInput } from './collective/collective-invoice.types.js';
import { buildTestInvoiceDocument } from './invoice-pdf.spec.support.js';
import { InvoicePdfRenderer } from './invoice-pdf.renderer.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';

async function renderable(overrides: Partial<CollectiveInvoiceInput>) {
  const { snapshot } = await prepareCollective(overrides);
  return toRenderableInvoiceSnapshot(snapshot, 'RE-2026-0001', 'invoice-1')!;
}

async function deliveryTable(overrides: Partial<CollectiveInvoiceInput>) {
  const { blocks } = buildTestInvoiceDocument(
    await renderable(overrides),
  ).snapshot;
  const table = blocks.find((block) => block.type === 'table');
  if (table?.type !== 'table') throw new Error('The invoice has no table.');
  return table;
}

const threeDeliveries = (): Partial<CollectiveInvoiceInput> => ({
  deliveries: [
    collectiveDelivery('1'),
    collectiveDelivery('2', {
      date: '2026-12-10',
      orderingCustomer: {
        type: 'COMPANY',
        company_name: 'Taxi Huber Filiale Nord',
        first_name: '',
        last_name: '',
      },
    }),
    collectiveDelivery('3', { date: '2026-12-31' }),
  ],
  lines: [
    collectiveLine('1', '1', '10.00'),
    collectiveLine('2', '1', '20.00'),
    collectiveLine('3', '2', '30.00'),
    collectiveLine('4', '3', '40.00', { partNumber: null }),
  ],
});

describe('deliveries of a collective invoice (AUT-4537)', () => {
  it('AC3: prints every delivery note with its date above its own lines', async () => {
    const { rows } = await deliveryTable(threeDeliveries());

    expect(rows.map(({ cells: [first], style }) => [style, first])).toEqual([
      ['group', expect.stringMatching(/^Lieferschein LS-2026-1 vom 0?3\.12\./)],
      [undefined, 'Part 1\nArt.-Nr.: P-1'],
      [undefined, 'Part 2\nArt.-Nr.: P-2'],
      [
        'group',
        expect.stringMatching(
          /^Lieferschein LS-2026-2 vom 10\.12\.\S+ · .+: Taxi Huber Filiale Nord$/,
        ),
      ],
      [undefined, 'Part 3\nArt.-Nr.: P-3'],
      ['group', expect.stringMatching(/^Lieferschein LS-2026-3 vom 31\.12\./)],
      [undefined, 'Part 4'],
    ]);
  });

  it("names the customer's order number in the heading of its delivery note (AUT-4910)", async () => {
    const { rows } = await deliveryTable({
      deliveries: [
        collectiveDelivery('1', { customerOrderNumber: 'PO-1' }),
        collectiveDelivery('2'),
      ],
      lines: [
        collectiveLine('1', '1', '10.00'),
        collectiveLine('2', '2', '20.00'),
      ],
    });

    const headings = rows
      .filter((row) => row.style === 'group')
      .map((row) => row.cells[0]);
    expect(headings[0]).toMatch(/LS-2026-1 .* · Ihre Bestellnummer: PO-1$/);
    expect(headings[1]).not.toContain('Bestellnummer');
  });

  it('shows the discount column only when a line has a discount', async () => {
    const without = await deliveryTable(threeDeliveries());
    const withDiscount = await deliveryTable({ lines: [returnedPennyLine()] });
    const labels = (table: typeof without) =>
      table.columns.map((column) => column.label);

    expect(labels(without)).not.toContain('Rabatt');
    expect(labels(withDiscount)).toContain('Rabatt');
    expect(withDiscount.rows[1].cells).toHaveLength(6);
    expect(withDiscount.rows[1].cells[3]).toMatch(/^10\D.*%$/);
    // The net frozen at the handover, not 1 x 0.05 less 10 %.
    expect(withDiscount.rows[1].cells[4]).toMatch(/0,05/);
  });

  describe('with Typst', () => {
    let renderer: InvoicePdfRenderer;

    beforeAll(() => {
      installTypst();
      renderer = new InvoicePdfRenderer(new TypstRenderer());
    }, 180_000);

    it('repeats the delivery note on every page of its lines', async () => {
      const lines = Array.from({ length: 80 }, (_, index) =>
        collectiveLine(String(index), '1', '1.00'),
      );
      const pdf = await renderer.render(
        'tenant-a',
        await renderable({ lines }),
      );

      const { pages } = await inspectPdf(pdf);
      const withLines = pages.filter(({ text }) => text.includes('Art.-Nr.'));
      expect(withLines.length).toBeGreaterThan(1);
      for (const { text } of withLines) {
        expect(text).toContain('Lieferschein LS-2026-1');
      }
    }, 60_000);

    it('renders the largest invoice, 250 delivery notes with 1,000 lines, in time', async () => {
      const deliveries = Array.from({ length: 250 }, (_, index) =>
        collectiveDelivery(String(index)),
      );
      const lines = Array.from({ length: 1000 }, (_, index) =>
        collectiveLine(String(index), String(Math.floor(index / 4)), '12.34'),
      );

      const pdf = await renderer.render(
        'tenant-a',
        await renderable({
          // Above EUR 10,000 an Austrian invoice needs the VAT ID.
          recipient: { ...collectiveRecipient, vat_id: 'ATU12345678' },
          deliveries,
          lines,
        }),
      );

      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }, 60_000);
  });
});
