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

    // TEMPORARY: measures variants in CI, replaced before the review.
    it('measures the render time', async () => {
      const typst = new TypstRenderer({
        timeoutMs: 20_000,
        slotWaitMs: 60_000,
      });
      const results: string[] = [];
      const measure = async (
        size: number,
        groups: string,
        perTable: number,
      ) => {
        const document = buildTestInvoiceDocument(
          await renderable({
            recipient: { ...collectiveRecipient, vat_id: 'ATU12345678' },
            deliveries: Array.from({ length: size / 10 }, (_, index) =>
              collectiveDelivery(String(index)),
            ),
            lines: Array.from({ length: size }, (_, index) =>
              collectiveLine(
                String(index),
                String(Math.floor(index / 10)),
                '12.34',
              ),
            ),
          }),
        );
        const blocks = document.snapshot.blocks.flatMap((block) => {
          if (block.type !== 'table') return [block];
          const rows = block.rows.map((row) =>
            row.style === 'group' && groups === 'plain'
              ? { ...row, style: 'strong' as const }
              : row,
          );
          const tables = [];
          for (let start = 0; start < rows.length; start += perTable) {
            tables.push({
              ...block,
              rows: rows.slice(start, start + perTable),
            });
          }
          return tables;
        });
        const startedAt = Date.now();
        const outcome = await typst
          .render({
            tenantId: 'tenant-a',
            ...document,
            snapshot: { ...document.snapshot, blocks },
          })
          .then(
            (pdf) => String(pdf.length),
            (error: Error) => error.message,
          );
        results.push(
          [size, groups, perTable, Date.now() - startedAt, outcome].join(' | '),
        );
      };
      for (const size of [500, 1000, 2000]) {
        await measure(size, 'group', 10_000);
        await measure(size, 'plain', 10_000);
        await measure(size, 'group', 110);
        await measure(size, 'plain', 110);
      }
      await measure(5000, 'group', 110);
      await measure(5000, 'plain', 110);
      console.log(`RENDER-TIMES\n${results.join('\n')}`);
      expect(results).toHaveLength(14);
    }, 400_000);
  });
});
