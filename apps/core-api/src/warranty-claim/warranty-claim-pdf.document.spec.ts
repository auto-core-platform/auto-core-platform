import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  inspectPdf,
  installTypst,
  logoPng,
} from '../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { buildWarrantyClaimDocument } from './warranty-claim-pdf.document.js';
import {
  formatDeEuro,
  type WarrantyClaimPdfContent,
} from './warranty-claim-pdf.content.js';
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
  data: {},
  causingPartLineItemId: null,
  mainLabourLineItemId: null,
  approvedAmountNet: null,
  differenceBearer: null,
  externalReference: 'REF-2026-0042',
  decisionDate: null,
  decisionNote: null,
  submitByDate: null,
  followUpDate: null,
  decisionOutcome: null,
  submittedAt: '2026-10-10T08:30:00.000Z',
  closedAt: null,
  createdAt: '2026-10-09T10:00:00.000Z',
  updatedAt: '2026-10-10T08:30:00.000Z',
  pdfGenerationError: null,
  refiledFromClaimId: null,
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

describe('warranty claim document blocks', () => {
  const blocksOf = (value: WarrantyClaimPdfContent) =>
    JSON.stringify(
      buildWarrantyClaimDocument('tenant-a', value).snapshot.blocks,
    ).replace(/\u00a0/g, ' ');

  it('formats amounts in EUR with German notation', () => {
    expect(formatDeEuro('1250')).toBe('1.250,00 €');
    expect(formatDeEuro('0.5')).toBe('0,50 €');
  });

  it('lists labour and part lines with unit and net amounts and the lines total', () => {
    const labour = {
      ...claim().lines[0],
      id: 'line-2',
      lineType: 'LABOR' as const,
      itemNo: 'LAB-KUPPLUNG',
      description: 'Kupplung entlüften',
      quantity: '2.500',
      unitPrice: '100.00',
      netAmount: '250.00',
    };
    const blocks = blocksOf(
      content({ claim: claim({ lines: [claim().lines[0], labour] }) }),
    );

    for (const expected of [
      'Arbeit',
      'Teil',
      'A1234567',
      'Kupplung entlüften',
      '2,5',
      '1.000,00 €',
      '250,00 €',
      'Summe der Positionen (netto)',
      '1.250,00 €',
    ]) {
      expect(blocks).toContain(expected);
    }
  });

  it('prints dates and times with a four-digit year', () => {
    const blocks = blocksOf(content());

    expect(blocks).toContain('Stand 10.10.2026, 11:00');
    expect(blocks).toContain('10.10.2026, 10:30');
    expect(blocks).not.toMatch(/\d{2}\.\d{2}\.\d{2},/);
  });

  it('keeps markup in the decision note, OEM reference and line texts literal', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const blocks = blocksOf(
      content({
        claim: claim({
          decisionNote: hostile,
          externalReference: hostile,
          lines: [
            { ...claim().lines[0], description: hostile, itemNo: hostile },
          ],
        }),
      }),
    );

    expect(blocks.split(hostile).length - 1).toBeGreaterThanOrEqual(4);
  });

  it('applies valid brand colours and falls back for malformed ones', () => {
    const tokensOf = (value: WarrantyClaimPdfContent) =>
      buildWarrantyClaimDocument('tenant-a', value).snapshot.branding.tokens;

    expect(tokensOf(content())).toMatchObject({
      primary_color: '#0a7d4b',
      secondary_color: '#111827',
    });
    expect(
      tokensOf(
        content({
          tokens: {
            primaryColor: 'red; background: url(x)',
            secondaryColor: '#12',
          },
        }),
      ),
    ).toMatchObject({
      primary_color: '#1d4ed8',
      secondary_color: '#0f172a',
    });
  });

  it('carries seller and order number into header and footer', () => {
    const { snapshot } = buildWarrantyClaimDocument(
      'tenant-a',
      content({
        seller: {
          name: 'Demo Werkstatt & Söhne GmbH',
          addressLines: [],
          vatId: null,
        },
      }),
    );

    expect(snapshot.branding.tokens.header_text).toBe(
      'Demo Werkstatt & Söhne GmbH',
    );
    expect(snapshot.footer.label).toContain('Auftrag WO-2026-0007');
    expect(snapshot.footer.page_numbers).toBe(true);
  });

  it('marks missing optional values with a dash instead of printing null', () => {
    const blocks = buildWarrantyClaimDocument(
      'tenant-a',
      content({
        claim: claim({ externalReference: null }),
        order: {
          orderNumber: 'WO-1',
          odometer: null,
          vehicle: { make: 'Demo', model: 'Roadster', vin: null, plate: null },
        },
      }),
    ).snapshot.blocks;
    const json = JSON.stringify(blocks);

    expect(json).not.toContain('null km');
    expect(json).not.toContain('"null"');
    expect(json).toContain(
      '{"label":"Kilometerstand bei Annahme","value":"–"}',
    );
  });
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

describe('warranty claim document with a partial approval (AUT-4229)', () => {
  const partial: Partial<WarrantyClaimResponse> = {
    status: 'APPROVED',
    decisionOutcome: 'APPROVED',
    claimedAmountNet: '1200.00',
    approvedAmountNet: '840.00',
    differenceBearer: 'INTERNAL',
  };
  const text = (overrides: Partial<WarrantyClaimResponse>) =>
    JSON.stringify(
      buildWarrantyClaimDocument('tenant', content({ claim: claim(overrides) }))
        .snapshot.blocks,
    );

  it('prints both amounts and the difference, but not who bears it', () => {
    const printed = text(partial);

    expect(printed).toContain('Status: Teilweise genehmigt');
    expect(printed).toContain(formatDeEuro('1200.00'));
    expect(printed).toContain('Zugesagter Betrag (netto)');
    expect(printed).toContain(formatDeEuro('840.00'));
    expect(printed).toContain('Differenz (netto)');
    expect(printed).toContain(formatDeEuro('360.00'));
    expect(printed).not.toContain('INTERNAL');
    expect(printed).not.toContain('Betrieb');
  });

  it('still says so once the claim is closed', () => {
    expect(text({ ...partial, status: 'CLOSED' })).toContain(
      'Status: Abgeschlossen · Teilweise genehmigt',
    );
  });

  it('prints a full approval as before', () => {
    const printed = text({ ...partial, approvedAmountNet: '1200.00' });

    expect(printed).toContain('Status: Genehmigt');
    expect(printed).not.toContain('Zugesagter Betrag');
    expect(printed).not.toContain('Differenz');
  });
});
