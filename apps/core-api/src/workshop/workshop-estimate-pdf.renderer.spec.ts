import { beforeAll, describe, expect, it } from 'vitest';
import { UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { CustomerType, WorkshopLineItemType } from '@prisma/client';
import {
  inspectPdf,
  installTypst,
  textRuns,
  logoPng,
} from '../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { WorkshopEstimatePdfRenderer } from './workshop-estimate-pdf.renderer.js';
import {
  buildEstimateSnapshot,
  estimateBrandingFixture,
} from './workshop-estimate.spec.support.js';

const TENANT = 'tenant-a';
const LOGO = {
  asset_id: 'asset-1',
  bucket: 'brand-assets',
  key: 'logos/asset-1.png',
  generation: '17',
  sha256: createHash('sha256').update(logoPng).digest('hex'),
  mime_type: 'image/png' as const,
  width: 120,
  height: 40,
};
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
const line = (index: number, description: string) => ({
  source_line_id: `line-${index}`,
  type: WorkshopLineItemType.LABOR,
  item_no: `ITEM-${index}`,
  description,
  quantity: '1.333',
  unit_price: '90.00',
  tax_rate: '20.00',
  net: '1234.56',
  tax: '246.91',
  gross: '1481.47',
});

/** Above the footer: the unbranded bottom margin of 22 mm. */
const BOTTOM_MARGIN_PT = (22 / 25.4) * 72;

describe('WorkshopEstimatePdfRenderer', () => {
  let renderer: WorkshopEstimatePdfRenderer;

  beforeAll(() => {
    installTypst();
    renderer = new WorkshopEstimatePdfRenderer(new TypstRenderer());
  }, 180_000);

  const render = async (
    overrides: Parameters<typeof buildEstimateSnapshot>[0] = {},
    logo?: Buffer,
  ) =>
    inspectPdf(
      await renderer.render({
        tenantId: TENANT,
        snapshot: buildEstimateSnapshot(overrides),
        logoPng: logo,
      }),
    );

  it('continues one item description that is longer than a page', async () => {
    const description = `${'Sehr ausführliche Beschreibung der Arbeit. '.repeat(250)}ENDEDERPOSITION`;

    const runs = await textRuns(
      await renderer.render({
        tenantId: TENANT,
        snapshot: buildEstimateSnapshot({ lines: [line(1, description)] }),
      }),
    );

    const last = runs.find((run) => run.text.includes('ENDEDERPOSITION'));
    expect(last?.page).toBeGreaterThan(1);
    expect(last?.y).toBeGreaterThan(BOTTOM_MARGIN_PT);
    expect(runs.filter((run) => run.text.trim() && run.y < 0)).toEqual([]);
  });

  it('prints the frozen version with parties, gross lines, totals, tax table and legal text', async () => {
    const snapshot = buildEstimateSnapshot();
    const { pages } = await render();
    const text = pages
      .map((page) => page.text)
      .join(' ')
      .replace(/\s/g, ' ');

    for (const expected of [
      'Kostenvoranschlag',
      'KV-2026-0001 · Version 1',
      'Musterwerkstatt GmbH',
      'Anna Beispiel',
      'W 123 AB',
      '98 450 km',
      'Ölwechsel',
      'Betrag brutto',
      '216,00 €',
      '180,00 €',
      '36,00 €',
      '20 %',
      'Seite 1 von',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).toContain(snapshot.legal.paragraphs[0].slice(0, 30));
    expect(text).not.toContain('ENTWURF');
  });

  it('uses the net columns for business customers and English wording with the German notice', async () => {
    const { pages } = await render({ customer: COMPANY, documentLocale: 'en' });
    const text = pages
      .map((page) => page.text)
      .join(' ')
      .replace(/\s/g, ' ');

    expect(text).toContain('Flotte Test GmbH');
    expect(text).toContain('90,00 €');
    expect(text).toContain('German');
  });

  it('keeps long descriptions and many lines on pages with a repeated header', async () => {
    const lines = Array.from({ length: 45 }, (_, index) =>
      line(index, `Prüfung ${'der Bremsanlage '.repeat(6)}${index}`),
    );
    const { pages } = await render({ lines });

    expect(pages.length).toBeGreaterThan(1);
    expect(pages[1]?.text).toContain('Bezeichnung');
    expect(pages.map((page) => page.text).join(' ')).toContain('ITEM-44');
  });

  it('paints the pinned logo on every page', async () => {
    const { pages } = await render(
      { branding: { ...estimateBrandingFixture, logo: LOGO } },
      logoPng,
    );

    expect(pages.every((page) => page.images === 1)).toBe(true);
  });

  it('refuses to render a pinned logo without its verified bytes', async () => {
    await expect(
      renderer.render({
        tenantId: TENANT,
        snapshot: buildEstimateSnapshot({
          branding: { ...estimateBrandingFixture, logo: LOGO },
        }),
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it.each([
    ['de', 'ENTWURF'],
    ['en', 'DRAFT'],
  ] as const)(
    'returns a %s draft PDF with the %s watermark',
    async (documentLocale, mark) => {
      const input = {
        tenantId: TENANT,
        snapshot: buildEstimateSnapshot({ documentLocale }),
      };

      const { pages } = await inspectPdf(await renderer.renderDraft(input));
      const issued = await inspectPdf(await renderer.render(input));

      expect(pages[0]?.text).toContain(mark);
      expect(issued.pages[0]?.text).not.toContain(mark);
    },
  );
});
