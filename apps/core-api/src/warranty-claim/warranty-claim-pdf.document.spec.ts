import { readFileSync } from 'node:fs';
import {
  inspectPdf,
  installTypst,
  logoPng,
} from '../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { buildWarrantyClaimDocument } from './warranty-claim-pdf.document.js';
import type { WarrantyClaimPdfContent } from './warranty-claim-pdf.layout.js';
import { WarrantyClaimPdfRenderer } from './warranty-claim-pdf.renderer.js';
import type { WarrantyClaimResponse } from './warranty-claim.mapper.js';

const claim = (
  overrides: Partial<WarrantyClaimResponse> = {},
): WarrantyClaimResponse => ({
  id: '5f1c1d2e-0000-4000-8000-000000000001',
  workshopOrderId: '5f1c1d2e-0000-4000-8000-000000000002',
  type: 'KULANZ',
  status: 'SUBMITTED_EXTERNALLY',
  complaint: 'Kupplung rutscht bei Kaltstart <script>x</script>',
  causeCorrection: 'Geberzylinder getauscht',
  claimedAmountNet: '1250.00',
  linesNetAmount: '1250.00',
  externalReference: 'REF-2026-0042',
  decisionDate: null,
  decisionNote: null,
  decisionOutcome: null,
  submittedAt: '2026-10-10T08:30:00.000Z',
  closedAt: null,
  createdAt: '2026-10-09T10:00:00.000Z',
  updatedAt: '2026-10-10T08:30:00.000Z',
  pdfGenerationError: null,
  lines: [
    {
      id: 'line-1',
      workshopTaskLineItemId: 'item-1',
      lineType: 'PART',
      itemNo: 'A1234567',
      description: 'Geberzylinder',
      quantity: '1.000',
      unitPrice: '1000.00',
      netAmount: '1000.00',
    },
  ],
  ...overrides,
});

const content = (
  overrides: Partial<WarrantyClaimPdfContent> = {},
): WarrantyClaimPdfContent => ({
  claim: claim(),
  order: {
    orderNumber: 'WO-2026-0007',
    odometer: 84210,
    vehicle: {
      make: 'Demo',
      model: 'Roadster',
      vin: 'DEMOVIN00000000001',
      plate: 'W-DEMO-1',
    },
  },
  seller: {
    name: 'Demo Werkstatt GmbH',
    addressLines: ['Musterweg 1', '1010 Wien'],
    vatId: 'ATU00000000',
  },
  tokens: { primaryColor: '#0a7d4b', secondaryColor: '#111827' },
  logoDataUrl: `data:image/png;base64,${logoPng.toString('base64')}`,
  generatedAt: new Date('2026-10-10T09:00:00.000Z'),
  ...overrides,
});

describe('warranty claim PDF document', () => {
  const renderer = new WarrantyClaimPdfRenderer(new TypstRenderer());

  beforeAll(() => {
    installTypst();
  }, 180_000);

  const textOf = async (value: WarrantyClaimPdfContent) => {
    const { pages } = await inspectPdf(
      await renderer.render('tenant-a', value),
    );
    return { pages, text: pages.map((page) => page.text).join(' ') };
  };

  it('prints vehicle, workshop, lines, totals and the transparent logo', async () => {
    const { pages, text } = await textOf(content());

    for (const expected of [
      'Kulanzantrag',
      'Auftrag WO-2026-0007',
      'Beim Hersteller eingereicht',
      'DEMOVIN00000000001',
      '84.210 km',
      'UID: ATU00000000',
      'Geberzylinder',
      '1.000,00 €',
      'Summe der Positionen (netto)',
      '1.250,00 €',
      'REF-2026-0042',
      '<script>x</script>',
      'Seite 1 von',
    ]) {
      expect(text).toContain(expected);
    }
    expect(pages[0]?.images).toBe(1);
  });

  it('says so when a claim has no lines and nothing is filled in', async () => {
    const { pages, text } = await textOf(
      content({
        claim: claim({
          lines: [],
          complaint: null,
          causeCorrection: null,
          claimedAmountNet: null,
        }),
        logoDataUrl: null,
      }),
    );

    expect(text).toContain('Keine Positionen zugeordnet.');
    expect(text).not.toContain('Summe der Positionen');
    expect(pages[0]?.images).toBe(0);
  });

  it('breaks long texts and many lines over pages and repeats the table header', async () => {
    const lines = Array.from({ length: 70 }, (_, index) => ({
      ...claim().lines[0],
      id: `line-${index}`,
      description: `Position ${index + 1}`,
    }));
    const { pages, text } = await textOf(
      content({
        claim: claim({
          lines,
          complaint: 'Sehr lange Beschwerde. '.repeat(80),
        }),
      }),
    );

    expect(pages.length).toBeGreaterThan(1);
    expect(text).toContain('Position 70');
    expect(pages[1]?.text).toContain('Bezeichnung');
    expect(text).toContain(`Seite ${pages.length} von ${pages.length}`);
  });

  it('keeps a long or markup-like seller name out of the bounded header text only', () => {
    const { snapshot } = buildWarrantyClaimDocument(
      'tenant-a',
      content({
        seller: {
          name: `<${'Lang '.repeat(40)}>`,
          addressLines: [],
          vatId: null,
        },
      }),
    );

    expect([...snapshot.branding.tokens.header_text]).toHaveLength(120);
    expect(snapshot.branding.tokens.header_text).not.toContain('<');
    expect(JSON.stringify(snapshot.blocks)).toContain('<Lang');
  });

  it('prints a submitted claim with a substitute, but refuses the character in a draft', async () => {
    const complaint = 'Widerstand 5 Ω';

    const submitted = await textOf(content({ claim: claim({ complaint }) }));
    const draft = textOf(
      content({ claim: claim({ complaint, status: 'DRAFT' }) }),
    );

    await expect(draft).rejects.toMatchObject({ status: 422 });
    expect(JSON.stringify(submitted)).toContain('Widerstand 5 \uFFFD');
  });

  it('no longer loads a browser', () => {
    const source = readFileSync(
      new URL('./warranty-claim-pdf.renderer.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/playwright|Browser/i);
  });
});
