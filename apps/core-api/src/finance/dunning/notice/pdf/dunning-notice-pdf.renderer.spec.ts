import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  inspectPdf,
  installTypst,
  logoPng,
} from '../../../../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../../../../pdf-typst/typst-renderer.js';
import type { DunningNoticeSnapshot } from '../dunning-notice.snapshot.js';
import { DunningNoticePdfRenderer } from './dunning-notice-pdf.renderer.js';
import { dunningSnapshot } from './dunning-notice-pdf.spec.support.js';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const branded = (): DunningNoticeSnapshot => ({
  ...dunningSnapshot(1),
  branding: {
    schema_version: 1,
    profile_id: 'profile-1',
    profile_revision: 2,
    preset_id: 'standard-v1',
    renderer_version: 'invoice-brand-v1',
    font_id: 'acp-sans-v1',
    tokens: {
      primary_color: '#1E3A5F',
      secondary_color: '#E5E7EB',
      header_band: 'primary',
      footer_band: 'secondary',
      header_text: 'Eingefrorener Briefkopf',
      footer_text: 'Eingefrorene Fußzeile',
    },
    logo: {
      asset_id: 'asset-1',
      bucket: 'brand',
      key: 'logo.png',
      generation: '1',
      sha256: sha(logoPng),
      mime_type: 'image/png',
      width: 120,
      height: 40,
    },
    resolved_at: '2026-05-04T08:00:00.000Z',
  },
});

describe('DunningNoticePdfRenderer', () => {
  const renderer = new DunningNoticePdfRenderer(new TypstRenderer());

  beforeAll(() => installTypst(), 120_000);

  it('re-renders to the identical SHA-256 with the frozen letterhead', async () => {
    const first = await renderer.render('tenant-a', branded(), logoPng);
    const second = await renderer.render('tenant-a', branded(), logoPng);

    expect(sha(second)).toBe(sha(first));
    const [page] = (await inspectPdf(first)).pages;
    expect(page.text).toContain('Eingefrorener Briefkopf');
    expect(page.images).toBe(1);
  });

  it('renders a notice approved before the branding was frozen without a letterhead', async () => {
    const pdf = await renderer.render('tenant-a', dunningSnapshot(1, 'en'));

    expect((await inspectPdf(pdf)).pages[0].text).toContain('Dunning notice 1');
  });
});
