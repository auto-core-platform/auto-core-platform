import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CustomerType, WorkshopLineItemType } from '@prisma/client';
import { escapeHtml } from '../common/pdf/pdf-layout.js';
import {
  buildWorkshopEstimateFooterTemplate,
  buildWorkshopEstimateHeaderTemplate,
  buildWorkshopEstimateHtmlDocument,
  buildWorkshopEstimateHtmlPreview,
  formatEstimateMoney,
} from './workshop-estimate-pdf.layout.js';
import {
  buildWorkshopEstimateValidityWindow,
  formatWorkshopEstimateValidUntil,
} from './workshop-estimate-snapshot.js';
import {
  buildEstimateSnapshot,
  ESTIMATE_ISSUED_AT,
  estimateBrandingFixture,
} from './workshop-estimate.spec.support.js';

const FONT_CSS = '/* font fixture */';
const LOGO_URL = 'data:image/png;base64,AAAA';

/** Real preview output for the web e2e screenshot (fonts left out to keep it small). Regenerate with UPDATE_PREVIEW_FIXTURE=1. */
const PREVIEW_FIXTURE = resolve(
  process.cwd(),
  '../core-web/e2e/fixtures/workshop-estimate-preview.html',
);

describe('workshop estimate PDF layout', () => {
  it('keeps the e2e preview fixture identical to the real preview output', () => {
    const html = buildWorkshopEstimateHtmlPreview(
      buildEstimateSnapshot(),
      null,
      '',
      escapeHtml,
    );
    if (process.env.UPDATE_PREVIEW_FIXTURE === '1') {
      writeFileSync(PREVIEW_FIXTURE, html);
    }
    expect(readFileSync(PREVIEW_FIXTURE, 'utf8')).toBe(html);
  });

  it('marks only the preview with the draft watermark, in the document language', () => {
    const de = buildEstimateSnapshot();
    const en = buildEstimateSnapshot({ documentLocale: 'en' });
    const frozen = buildWorkshopEstimateHtmlDocument(de, FONT_CSS, escapeHtml);
    const preview = (snapshot: typeof de) =>
      buildWorkshopEstimateHtmlDocument(snapshot, FONT_CSS, escapeHtml, {
        draftWatermark: true,
      });

    expect(frozen).not.toContain('draft-watermark');
    expect(preview(de)).toContain('aria-hidden="true">ENTWURF<');
    expect(preview(en)).toContain('aria-hidden="true">DRAFT<');
    expect(preview(de)).toContain('<h1>Kostenvoranschlag</h1>');
  });

  it('wraps the preview with header, footer and logo, and keeps the watermark', () => {
    const html = buildWorkshopEstimateHtmlPreview(
      buildEstimateSnapshot(),
      LOGO_URL,
      FONT_CSS,
      escapeHtml,
    );

    expect(html.indexOf(LOGO_URL)).toBeGreaterThan(html.indexOf('<body>'));
    expect(html.indexOf(LOGO_URL)).toBeLessThan(html.indexOf('<h1>'));
    expect(html).toContain('draft-watermark');
    expect(html).toContain('KV-2026-0001 · Version 1');
    expect(html).not.toContain('class="pageNumber"');
    expect(html.trimEnd().endsWith('</html>')).toBe(true);
    // Same side margin as the PDF page; the bands stay outside of it and the fonts are not repeated.
    expect(html).toContain('.preview-page{padding:0 16mm}');
    expect(html.indexOf('<main class="preview-page">')).toBeGreaterThan(
      html.indexOf(LOGO_URL),
    );
    expect(html.split(FONT_CSS).length - 1).toBe(1);
    expect(html).not.toMatch(/Version 1 · <\/span>/);
  });

  it('prints the title, the estimate number and version, and the exact expiry', () => {
    const snapshot = buildEstimateSnapshot();
    const html = buildWorkshopEstimateHtmlDocument(snapshot, FONT_CSS, escapeHtml);

    const { validUntil } = buildWorkshopEstimateValidityWindow(ESTIMATE_ISSUED_AT);
    expect(html).toContain('<h1>Kostenvoranschlag</h1>');
    expect(html).toContain('KV-2026-0001 · Version 1');
    expect(html).toContain('Gültig bis');
    expect(html).toContain(`${formatWorkshopEstimateValidUntil(validUntil)} Uhr`);
    expect(html).toContain('WO-2026-0007');
    expect(html).toContain(
      `${new Intl.NumberFormat('de-AT').format(98450)} km`,
    );
  });

  it('prints the frozen legal paragraphs as stored and includes the free-of-charge sentence only while free', () => {
    const free = buildEstimateSnapshot();
    const freeHtml = buildWorkshopEstimateHtmlDocument(free, FONT_CSS, escapeHtml);
    for (const paragraph of free.legal.paragraphs) {
      expect(freeHtml).toContain(escapeHtml(paragraph));
    }
    expect(freeHtml).toContain('Die Erstellung dieses Kostenvoranschlags ist für Sie kostenlos.');

    const paid = buildEstimateSnapshot({ freeOfCharge: false });
    const paidHtml = buildWorkshopEstimateHtmlDocument(paid, FONT_CSS, escapeHtml);
    expect(paidHtml).not.toContain('ist für Sie kostenlos');
  });

  it('keeps the legal copy within the approved wording (no e-signature term, no price-increase sentence)', () => {
    const html = buildWorkshopEstimateHtmlDocument(
      buildEstimateSnapshot(),
      FONT_CSS,
      escapeHtml,
    );

    expect(html).not.toMatch(/digital signiert/i);
    expect(html).not.toMatch(/Preiserhöhung|Preissteigerung/i);
    expect(html).toContain('unverbindlich');
  });

  it('prints the gross total with its breakdown for a private customer', () => {
    const snapshot = buildEstimateSnapshot();
    const html = buildWorkshopEstimateHtmlDocument(snapshot, FONT_CSS, escapeHtml);

    expect(snapshot.document.price_display).toBe('GROSS');
    expect(html).toContain('Gesamtbetrag brutto');
    expect(html).toContain(formatEstimateMoney('216.00'));
    expect(html).toContain('Betrag brutto');
    expect(html).not.toContain('Einzelpreis netto');
    expect(html).toContain('<table class="tax-breakdown">');
  });

  it('AUT-1168: prints salutation, title, name and suffix in the customer block', () => {
    const base = buildEstimateSnapshot();
    const snapshot = buildEstimateSnapshot({
      customer: {
        ...base.customer,
        first_name: 'Max',
        last_name: 'Muster',
        salutation: 'MR',
        title: 'Dr.',
        title_suffix: 'BSc',
      },
    });
    const html = buildWorkshopEstimateHtmlDocument(snapshot, FONT_CSS, escapeHtml);

    expect(html).toContain('Herrn Dr. Max Muster, BSc');
  });

  it('AUT-1168: prints the plain name when no salutation fields are set', () => {
    const base = buildEstimateSnapshot();
    const html = buildWorkshopEstimateHtmlDocument(base, FONT_CSS, escapeHtml);

    expect(html).toContain(`${base.customer.first_name} ${base.customer.last_name}`);
    expect(html).not.toContain(`${base.customer.last_name},`);
  });

  it('prints net amounts with the VAT lines for a company customer', () => {
    const snapshot = buildEstimateSnapshot({
      customer: {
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
      },
    });
    const html = buildWorkshopEstimateHtmlDocument(snapshot, FONT_CSS, escapeHtml);

    expect(snapshot.document.price_display).toBe('NET_WITH_VAT');
    expect(html).toContain('Einzelpreis netto');
    expect(html).toContain('Betrag netto');
    expect(html).toContain('Flotte Test GmbH');
    expect(html).toContain('UID: ATU12345678');
    expect(html).toContain('Gesamtbetrag brutto');
  });

  it('escapes customer, vehicle and line text instead of rendering it as markup', () => {
    const snapshot = buildEstimateSnapshot({
      customer: {
        type: CustomerType.PRIVATE,
        company_name: null,
        first_name: '<img src=x onerror=alert(1)>',
        last_name: 'Beispiel',
        email: null,
        phone: null,
        vat_id: null,
        address_street: null,
        address_city: null,
        address_zip: null,
        address_country: null,
      },
      lines: [
        {
          source_line_id: 'line-x',
          type: WorkshopLineItemType.PART,
          item_no: 'PRT-1',
          description: '<script>alert(1)</script>',
          quantity: '1.000',
          unit_price: '10.00',
          tax_rate: '20.00',
          net: '10.00',
          tax: '2.00',
          gross: '12.00',
        },
      ],
      totals: {
        total_net: '10.00',
        total_tax: '2.00',
        total_gross: '12.00',
        tax_breakdown: [{ rate: '20.00', net: '10.00', tax: '2.00', gross: '12.00' }],
      },
    });
    const html = buildWorkshopEstimateHtmlDocument(snapshot, FONT_CSS, escapeHtml);

    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('uses only a six-digit hex colour from the frozen tokens', () => {
    const snapshot = buildEstimateSnapshot({
      branding: {
        ...estimateBrandingFixture,
        tokens: {
          ...estimateBrandingFixture.tokens,
          primary_color: 'red;}body{display:none',
        },
      },
    });
    const html = buildWorkshopEstimateHtmlDocument(snapshot, FONT_CSS, escapeHtml);
    const header = buildWorkshopEstimateHeaderTemplate(snapshot, null, escapeHtml);

    expect(html).not.toContain('display:none');
    expect(html).toContain('color: #111827');
    expect(header).not.toContain('display:none');
  });

  it('places the logo in the page header only when a frozen logo is pinned', () => {
    const withoutLogo = buildEstimateSnapshot();
    expect(
      buildWorkshopEstimateHeaderTemplate(withoutLogo, null, escapeHtml, FONT_CSS),
    ).not.toContain('<img');

    const withLogo = buildEstimateSnapshot({
      branding: {
        ...estimateBrandingFixture,
        logo: {
          asset_id: 'asset-1',
          bucket: 'brand-assets',
          key: 'logos/asset-1.png',
          generation: '17',
          sha256: 'a'.repeat(64),
          mime_type: 'image/png',
          width: 120,
          height: 40,
        },
      },
    });
    const header = buildWorkshopEstimateHeaderTemplate(
      withLogo,
      LOGO_URL,
      escapeHtml,
      FONT_CSS,
    );
    expect(header).toContain(`src="${LOGO_URL}"`);
    expect(
      buildWorkshopEstimateHtmlDocument(withLogo, FONT_CSS, escapeHtml),
    ).not.toContain('<img');
  });

  it('labels every page footer with the estimate number, version and page numbers', () => {
    const footer = buildWorkshopEstimateFooterTemplate(
      buildEstimateSnapshot(),
      escapeHtml,
      FONT_CSS,
    );

    expect(footer).toContain('Kostenvoranschlag KV-2026-0001 · Version 1');
    expect(footer).toContain('class="pageNumber"');
    expect(footer).toContain('class="totalPages"');
  });

  it('keeps the issue date on the printed document', () => {
    const html = buildWorkshopEstimateHtmlDocument(
      buildEstimateSnapshot(),
      FONT_CSS,
      escapeHtml,
    );
    expect(html).toContain('10.10.2026');
  });

  describe('items table number columns', () => {
    const itemsHtml = (snapshot: ReturnType<typeof buildEstimateSnapshot>) =>
      buildWorkshopEstimateHtmlDocument(snapshot, FONT_CSS, escapeHtml);

    it('right-aligns number headers like their values (th.num beats th)', () => {
      const html = itemsHtml(buildEstimateSnapshot());
      expect(html).toMatch(
        /table\.items th\.num,\s*table\.items td\.num\s*\{\s*text-align:\s*right;/,
      );
      const thead = html.match(/<thead><tr>(.*?)<\/tr><\/thead>/s)?.[1] ?? '';
      expect(thead).toMatch(/<th class="num">Menge<\/th>/);
      expect(thead).not.toMatch(/<th>Menge<\/th>/);
    });

    it.each([
      [WorkshopLineItemType.LABOR, '1.2', '1,2 Std.'],
      [WorkshopLineItemType.LABOR, '1.333', '1,333 Std.'],
      [WorkshopLineItemType.LABOR, '12.345', '12,345 Std.'],
      [WorkshopLineItemType.PART, '1.2', '1,2'],
      [WorkshopLineItemType.PART, '1.333', '1,333'],
      [WorkshopLineItemType.PART, '12.345', '12,345'],
    ])(
      'renders %s quantity %s as a num cell in the Menge column',
      (type, quantity, printed) => {
        const base = buildEstimateSnapshot();
        const [first] = base.lines;
        if (!first) throw new Error('fixture line missing');
        const html = itemsHtml(
          buildEstimateSnapshot({
            lines: [
              {
                ...first,
                type,
                quantity,
              },
            ],
          }),
        );
        const row = html.match(/<tbody><tr>(.*?)<\/tr>/s)?.[1] ?? '';
        const cells = row.match(/<td[^>]*>.*?<\/td>/gs) ?? [];
        expect(cells[2]).toBe(`<td class="num">${printed}</td>`);
        const headers = html.match(/<thead><tr>(.*?)<\/tr>/s)?.[1] ?? '';
        expect((headers.match(/<th[^>]*>.*?<\/th>/gs) ?? [])[2]).toBe(
          '<th class="num">Menge</th>',
        );
      },
    );

    it('fixes column widths with a colgroup that matches the column count', () => {
      const company = buildEstimateSnapshot({
        customer: {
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
        },
      });
      const counts = [buildEstimateSnapshot(), company].map((snapshot) => {
        const html = itemsHtml(snapshot);
        const cols = html.match(/<colgroup>(.*?)<\/colgroup>/s)?.[1] ?? '';
        const headers = html.match(/<thead><tr>(.*?)<\/tr><\/thead>/s)?.[1] ?? '';
        expect((cols.match(/<col/g) ?? []).length).toBe(
          (headers.match(/<th/g) ?? []).length,
        );
        return (cols.match(/<col/g) ?? []).length;
      });
      expect(counts).toEqual([5, 6]);
    });
  });
});

describe('workshop estimate of a company without a contact person (AUT-2994)', () => {
  it('prints the company name exactly once in the customer block', () => {
    const base = buildEstimateSnapshot();
    const html = buildWorkshopEstimateHtmlDocument(
      {
        ...base,
        customer: {
          ...base.customer,
          type: CustomerType.COMPANY,
          company_name: 'Muster Taxi KG',
          first_name: '',
          last_name: '',
        },
      },
      FONT_CSS,
      escapeHtml,
    );
    expect(html.split('Muster Taxi KG')).toHaveLength(2);
  });
});
