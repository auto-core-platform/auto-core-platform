import { CustomerType, WorkshopLineItemType } from '@prisma/client';
import type { Browser } from 'playwright';
import { escapeHtml } from '../src/common/pdf/pdf-layout.js';
import { PlaywrightBrowserService } from '../src/common/services/playwright-browser.service.js';
import { buildWorkshopEstimateHtmlDocument } from '../src/workshop/workshop-estimate-pdf.layout.js';
import { buildEstimateSnapshot } from '../src/workshop/workshop-estimate.spec.support.js';

/** A4 (210 mm) minus the 2 x 16 mm page margins the renderer uses, in CSS px (96 dpi). */
const A4_CONTENT_WIDTH_PX = Math.round(((210 - 32) / 25.4) * 96);
const TOLERANCE_PX = 1;
/** Index of the Menge column in both layouts (Nr., Bezeichnung, Menge, ...). */
const QUANTITY_COLUMN = 2;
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

type Box = { left: number; right: number; textRight: number };
type Measured = {
  headers: Box[];
  rows: Array<{
    cells: Box[];
    classes: string[];
    overflow: boolean[];
    height: number;
  }>;
};

describe('workshop estimate PDF items table at A4 width (rendered)', () => {
  const service = new PlaywrightBrowserService();
  let browser: Browser;

  beforeAll(async () => {
    browser = await service.getBrowser();
  });

  afterAll(async () => {
    await service.onModuleDestroy();
  });

  async function measure(customer?: typeof COMPANY): Promise<Measured> {
    const snapshot = buildEstimateSnapshot({
      lines: LINES,
      ...(customer ? { customer } : {}),
    });
    const html = buildWorkshopEstimateHtmlDocument(snapshot, '', escapeHtml);
    const page = await browser.newPage({
      viewport: { width: A4_CONTENT_WIDTH_PX, height: 1200 },
    });
    try {
      await page.setContent(html);
      return await page.evaluate(() => {
        type Box = { left: number; right: number; textRight: number };
        const box = (el: Element): Box => {
          const r = el.getBoundingClientRect();
          // Right edge of the printed text, i.e. what text-align decides (not the cell box).
          const range = document.createRange();
          range.selectNodeContents(el);
          return { left: r.left, right: r.right, textRight: range.getBoundingClientRect().right };
        };
        const table = document.querySelector('table.items');
        if (!table) throw new Error('items table missing');
        return {
          headers: [...table.querySelectorAll('thead th')].map(box),
          rows: [...table.querySelectorAll('tbody tr')].map((tr) => {
            const cells = [...tr.querySelectorAll('td')];
            return {
              cells: cells.map(box),
              classes: cells.map((c) => c.className),
              overflow: cells.map((c) => c.scrollWidth > c.clientWidth),
              height: tr.getBoundingClientRect().height,
            };
          }),
        };
      });
    } finally {
      await page.close();
    }
  }

  const CASES = [
    ['gross (private customer, 5 columns)', undefined],
    ['net (company customer, 6 columns)', COMPANY],
  ] as const;

  it('right-aligns header and values of every number column', async () => {
    for (const [, customer] of CASES) {
      const { headers, rows } = await measure(customer);
      expect(rows).toHaveLength(LINES.length);
      for (const row of rows) {
        expect(row.cells).toHaveLength(headers.length);
        headers.forEach((header, column) => {
          const cell = row.cells[column];
          if (!cell) throw new Error(`cell ${column} missing`);
          if (column >= QUANTITY_COLUMN) {
            expect(row.classes[column]).toBe('num');
            expect(
              Math.abs(cell.textRight - header.textRight),
            ).toBeLessThanOrEqual(TOLERANCE_PX);
          }
        });
      }
    }
  });

  it('keeps every value, also with a wrapping description, inside its own column', async () => {
    for (const [, customer] of CASES) {
      const { headers, rows } = await measure(customer);
      for (const row of rows) {
        headers.forEach((header, column) => {
          const cell = row.cells[column];
          if (!cell) throw new Error(`cell ${column} missing`);
          expect(cell.left).toBeGreaterThanOrEqual(header.left - TOLERANCE_PX);
          expect(cell.right).toBeLessThanOrEqual(header.right + TOLERANCE_PX);
          expect(row.overflow[column]).toBe(false);
        });
      }
      const [short, wrapped] = rows;
      expect(wrapped?.height ?? 0).toBeGreaterThan((short?.height ?? 0) * 1.5);
    }
  });

  it('lets no two columns overlap and stays within the A4 content width', async () => {
    for (const [, customer] of CASES) {
      const { headers } = await measure(customer);
      headers.slice(1).forEach((header, i) => {
        const previous = headers[i];
        if (!previous) throw new Error('header missing');
        expect(header.left).toBeGreaterThanOrEqual(previous.right - TOLERANCE_PX);
      });
      expect(headers[headers.length - 1]?.right).toBeLessThanOrEqual(
        A4_CONTENT_WIDTH_PX + TOLERANCE_PX,
      );
    }
  });
});
