import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  inspectPdf,
  installTypst,
  logoPng,
  rasterizeFirstPage,
} from '../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import {
  createDocumentBrandPreview,
  type DocumentBrandSample,
} from './document-branding-preview.js';
import { DEFAULT_DOCUMENT_BRAND_THEME } from './theme-v1.js';

const TENANT = 'tenant-a';

describe('createDocumentBrandPreview', () => {
  const renderer = new TypstRenderer();
  const preview = (
    theme: Record<string, unknown> = {},
    sample: DocumentBrandSample = 'AT_STANDARD',
    logo?: Buffer,
  ) =>
    createDocumentBrandPreview(
      { ...DEFAULT_DOCUMENT_BRAND_THEME, ...theme },
      sample,
      TENANT,
      logo,
    );
  const pixels = async (built: ReturnType<typeof preview>) =>
    rasterizeFirstPage(
      await renderer.render({ tenantId: TENANT, ...built.document }),
    );
  const pdfText = async (built: ReturnType<typeof preview>) => {
    const inspected = await inspectPdf(
      await renderer.render({ tenantId: TENANT, ...built.document }),
    );
    return inspected.pages.map((page) => page.text).join(' ');
  };

  beforeAll(() => installTypst(), 180_000);

  it('matches the bundled font checksum manifest', () => {
    const manifest = JSON.parse(
      readFileSync(
        new URL('./assets/font-manifest.json', import.meta.url),
        'utf8',
      ),
    ) as { files: Record<string, string> };
    for (const [filename, expected] of Object.entries(manifest.files)) {
      const digest = createHash('sha256')
        .update(readFileSync(new URL(`./assets/${filename}`, import.meta.url)))
        .digest('hex');
      expect(`sha256:${digest}`).toBe(expected);
    }
  });

  it('warns about and cuts an overflowing header, never the footer', async () => {
    const footerText = 'REPAIR SHOP '.repeat(10).trim();
    const built = preview({ headerText: 'W'.repeat(120), footerText });

    expect(built.warnings).toEqual(['HEADER_TEXT_MAY_BE_CLIPPED']);
    const text = await pdfText(built);
    expect(text.match(/…/g)).toHaveLength(1);
    expect(text.replace(/\s+/g, '')).toContain(footerText.replace(/ /g, ''));
  });

  it.each([
    ['AT_STANDARD', 'RE-2026-0001', '1010 Austria'],
    ['DE_STANDARD', 'RE-2026-0002', '1010 Germany'],
  ] as const)(
    'renders only the synthetic %s sample and identifies it as a sample',
    async (sample, number, city) => {
      const text = await pdfText(preview({}, sample));

      expect(text).toContain('SAMPLE — NOT AN INVOICE');
      expect(text).toContain(number);
      expect(text).toContain(city);
      expect(text).toContain('€ 1.200,00');
    },
  );

  it('treats decorative text as literal text', async () => {
    const text = await pdfText(
      preview({ headerText: 'R&D "service" #panic("x")' }),
    );

    expect(text).toContain('R&D "service" #panic("x")');
  });

  it('gives pixel-identical pages for identical input and different pages for another theme', async () => {
    const theme = { headerBand: 'primary', headerText: 'AutoCore Demo' };

    const first = await pixels(preview(theme, 'AT_STANDARD', logoPng));
    const second = await pixels(preview(theme, 'AT_STANDARD', logoPng));
    const other = await pixels(
      preview({ ...theme, primaryColor: '#7F1D1D' }, 'AT_STANDARD', logoPng),
    );

    expect(first.equals(second)).toBe(true);
    expect(first.equals(other)).toBe(false);
  });
});
