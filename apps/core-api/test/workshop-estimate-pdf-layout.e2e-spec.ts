import { CustomerType, WorkshopLineItemType } from '@prisma/client';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  inspectPdf,
  installTypst,
} from '../src/pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../src/pdf-typst/typst-renderer.js';
import { WorkshopEstimatePdfRenderer } from '../src/workshop/workshop-estimate-pdf.renderer.js';
import { buildEstimateSnapshot } from '../src/workshop/workshop-estimate.spec.support.js';

/** A4 width in points and the two 16 mm page margins of the letterhead template. */
const A4_WIDTH_PT = 595.28;
const MARGIN_PT = (16 / 25.4) * 72;
const TOLERANCE_PT = 2.5;
const LONG_DESCRIPTION = `Hauptuntersuchung mit Abgasuntersuchung ${'und zusätzliche Prüfung der Bremsanlage '.repeat(4)}`;

const COMPANY = {
  type: CustomerType.COMPANY,
  company_name: 'Flotte Test GmbH',
  first_name: 'Anna',
  last_name: 'Beispiel',
  email: 'fleet@example.test',
  phone: null,
  vat_id: 'ATU12345678',
  address_street: 'Hauptstraße 2',
  address_city: 'Graz',
  address_zip: '8010',
  address_country: 'AT',
};

function line(
  index: number,
  type: WorkshopLineItemType,
  quantity: string,
  description: string,
) {
  return {
    source_line_id: `line-${index}`,
    type,
    item_no: `ITEM-${index}`,
    description,
    quantity,
    unit_price: '90.00',
    tax_rate: '20.00',
    net: '1234.56',
    tax: '246.91',
    gross: '1481.47',
  };
}

const LINES = [
  line(1, WorkshopLineItemType.LABOR, '1.2', 'Ölwechsel'),
  line(2, WorkshopLineItemType.LABOR, '1.333', LONG_DESCRIPTION),
  line(3, WorkshopLineItemType.LABOR, '12.345', 'Fahrwerk vermessen'),
  line(4, WorkshopLineItemType.PART, '1.2', 'Dichtung'),
  line(5, WorkshopLineItemType.PART, '1.333', LONG_DESCRIPTION),
];

type Run = { text: string; x: number; y: number; right: number };

/** Positioned text of the first page. */
async function textRuns(pdf: Buffer): Promise<Run[]> {
  const task = getDocument({ data: Uint8Array.from(pdf), verbosity: 0 });
  const document = await task.promise;
  try {
    const content = await (await document.getPage(1)).getTextContent();
    return content.items.flatMap((item) => {
      if (!('str' in item) || !item.str.trim()) return [];
      const [, , , , x = 0, y = 0] = item.transform as number[];
      return [{ text: item.str.trim(), x, y, right: x + item.width }];
    });
  } finally {
    await task.destroy();
  }
}

const CASES = [
  [
    'gross (private customer)',
    undefined,
    ['Menge', 'USt', 'Betrag brutto'],
    ['2', '20 %', '1.481,47'],
  ],
  [
    'net (company customer)',
    COMPANY,
    ['Menge', 'Einzelpreis netto', 'USt', 'Betrag netto'],
    ['2', '90,00', '20 %', '1.234,56'],
  ],
] as const;

describe('workshop estimate PDF items table (rendered)', () => {
  let renderer: WorkshopEstimatePdfRenderer;

  beforeAll(() => {
    installTypst();
    renderer = new WorkshopEstimatePdfRenderer(new TypstRenderer());
  }, 180_000);

  const runsFor = async (customer?: typeof COMPANY) =>
    textRuns(
      await renderer.render({
        tenantId: 'tenant-a',
        snapshot: buildEstimateSnapshot({
          lines: LINES,
          ...(customer ? { customer } : {}),
        }),
      }),
    );

  it.each(CASES)(
    'keeps the %s columns right-aligned, apart and inside the page',
    async (_name, customer, headers) => {
      const runs = await runsFor(customer);
      const headerRuns = headers.map((header) => {
        const run = runs.find((candidate) => candidate.text === header);
        if (!run) throw new Error(`header ${header} missing`);
        return run;
      });
      const firstRow = runs.find((run) => run.text.startsWith('ITEM-1'));
      if (!firstRow) throw new Error('first row missing');
      const [headerY] = headerRuns.map((run) => run.y);

      headerRuns.forEach((header, index) => {
        // Every figure printed below this header ends where the header ends.
        const column = runs.filter(
          (run) =>
            run.y < (headerY ?? 0) &&
            Math.abs(run.right - header.right) <= TOLERANCE_PT,
        );
        expect(column.length).toBeGreaterThanOrEqual(LINES.length);
        const previous = headerRuns[index - 1];
        if (previous) expect(header.x).toBeGreaterThan(previous.right);
      });
      for (const run of runs) {
        expect(run.right).toBeLessThanOrEqual(
          A4_WIDTH_PT - MARGIN_PT + TOLERANCE_PT,
        );
      }
    },
  );

  it('keeps a long quantity with its unit on one line', async () => {
    const runs = await runsFor();

    expect(runs.map((run) => run.text.replace(/\s/g, ' '))).toContain(
      '12,345 Std.',
    );
  });

  it('wraps a long description inside its column', async () => {
    const runs = await runsFor();
    const quantity = runs.find((run) => run.text === 'Menge');
    const wrapped = runs.filter((run) => run.text.includes('Bremsanlage'));

    expect(wrapped.length).toBeGreaterThan(2);
    for (const run of wrapped) {
      expect(run.right).toBeLessThan(quantity?.x ?? 0);
    }
  });

  it('continues a long estimate on further pages under a repeated table header', async () => {
    const lines = Array.from({ length: 60 }, (_, index) =>
      line(index + 1, WorkshopLineItemType.PART, '1', `Teil ${index + 1}`),
    );
    const pdf = await renderer.render({
      tenantId: 'tenant-a',
      snapshot: buildEstimateSnapshot({ lines }),
    });

    const { pages } = await inspectPdf(pdf);

    expect(pages.length).toBeGreaterThan(1);
    expect(pages[1]?.text).toContain('Menge');
    expect(pages.map((page) => page.text).join(' ')).toContain('ITEM-60');
  });
});
