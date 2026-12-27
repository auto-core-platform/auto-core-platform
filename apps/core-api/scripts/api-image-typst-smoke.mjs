/**
 * Runs inside the built `api` image (ADR-0055): purchase order, stock transfer documents and weekly
 * report render in the API process, so the image build fails when the toolchain or the sandbox there
 * cannot produce them.
 */
import assert from 'node:assert/strict';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { TypstRenderer } from '../dist/pdf-typst/typst-renderer.js';
import { buildPurchaseOrderDocument } from '../dist/purchase/purchase-order-document.document.js';
import { WeeklyReportPdfRenderer } from '../dist/reports/weekly-report/weekly-report-pdf.renderer.js';
import { buildStockTransferDocument } from '../dist/stock-transfer/stock-transfer-document.document.js';

const tenantId = 'smoke';
const renderer = new TypstRenderer();
const date = new Date('2026-03-02T09:00:00Z');
const party = { name: 'Smoke GmbH', email: null, street: null, zipCity: null };

async function assertPdfShows(name, pdf, expected) {
  const task = getDocument({
    data: Uint8Array.from(pdf),
    useSystemFonts: false,
    verbosity: 0,
  });
  const content = await (await (await task.promise).getPage(1)).getTextContent();
  await task.destroy();
  const text = content.items.map((item) => item.str ?? '').join(' ');
  assert.ok(text.includes(expected), `${name}: "${expected}" is missing`);
  console.log(`api-image-typst-smoke: ${name} ok (${pdf.length} bytes)`);
}

const purchaseOrder = buildPurchaseOrderDocument(
  tenantId,
  {
    orderNumber: 'PO-SMOKE-1',
    createdAt: date,
    buyer: { ...party, phone: null },
    vendor: { ...party, customerNumber: null, country: null, vatId: null },
    delivery: { name: 'Smoke Site', street: null, zipCity: null },
    supplierNote: null,
    contact: null,
    lines: [],
    total: '€ 0,00',
    deliveryDate: null,
  },
  'de',
);
await assertPdfShows(
  'purchase order',
  await renderer.render({ tenantId, ...purchaseOrder }),
  'PO-SMOKE-1',
);

for (const kind of ['packing-slip', 'delivery-note']) {
  const transfer = buildStockTransferDocument(
    tenantId,
    {
      kind,
      transferNumber: 'UML-SMOKE-1',
      fromSiteName: 'A',
      toSiteName: 'B',
      requestedAt: date,
      printedAt: date,
      lines: [{ sku: 'S1', name: 'Teil', qty: '1', binCode: null }],
    },
    'de',
  );
  await assertPdfShows(
    kind,
    await renderer.render({ tenantId, ...transfer }),
    'UML-SMOKE-1',
  );
}

const noAmounts = { net: '0.00', vat: '0.00', gross: '0.00' };
const weeklyReport = await new WeeklyReportPdfRenderer(renderer).render(
  tenantId,
  {
    site: { id: 's1', name: 'Smoke Site', timezone: 'Europe/Vienna' },
    period: { from: '2026-03-02', to: '2026-03-08', iso_week: '2026-W10' },
    revenue: {
      totals: noAmounts,
      by_source: [],
      by_revenue_group: [],
      invoice_count: 0,
    },
    workshop_kpis: {
      totals: {
        utilisation_percent: null,
        productivity_percent: null,
        average_net_revenue_per_order: null,
        closed_orders: 0,
      },
      parts_turnover: { turnover: null },
    },
    open_estimates: [],
    completed_orders: [],
  },
);
await assertPdfShows('weekly report', weeklyReport, 'Smoke Site');
