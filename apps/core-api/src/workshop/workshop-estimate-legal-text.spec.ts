import { describe, expect, it } from 'vitest';
import {
  WORKSHOP_ESTIMATE_LEGAL_TEXT_VERSION,
  buildWorkshopEstimateLegalBlock,
  buildWorkshopEstimateLegalBlockEn,
} from './workshop-estimate-legal-text.js';
import { createPdfTranslator } from '../common/i18n/pdf-i18n.js';
import { formatWorkshopEstimateValidUntil } from './workshop-estimate-snapshot.js';

describe('workshop estimate legal block', () => {
  it('always states the estimate is non-binding and uses the Sie-form', () => {
    const block = buildWorkshopEstimateLegalBlock({
      freeOfCharge: true,
      validUntilLabel: '24.10.2026, 10:00',
    });
    const text = block.paragraphs.join(' ');

    expect(block.text_version).toBe(WORKSHOP_ESTIMATE_LEGAL_TEXT_VERSION);
    expect(text).toContain('unverbindlich');
    expect(text).toContain('Sie');
    expect(text).toContain('Gültig bis 24.10.2026, 10:00 Uhr.');
  });

  it('never carries an up-to-15-percent-without-notice sentence', () => {
    const text = buildWorkshopEstimateLegalBlock({
      freeOfCharge: true,
      validUntilLabel: '24.10.2026',
    }).paragraphs.join(' ');

    expect(text).not.toMatch(/15\s?%/);
    expect(text).not.toContain('ohne Ankündigung');
  });

  it('changes its hash when the validity date or the wording changes', () => {
    const first = buildWorkshopEstimateLegalBlock({
      freeOfCharge: true,
      validUntilLabel: '24.10.2026',
    });
    const again = buildWorkshopEstimateLegalBlock({
      freeOfCharge: true,
      validUntilLabel: '24.10.2026',
    });
    const later = buildWorkshopEstimateLegalBlock({
      freeOfCharge: true,
      validUntilLabel: '25.10.2026',
    });

    expect(first.text_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(again.text_sha256).toBe(first.text_sha256);
    expect(later.text_sha256).not.toBe(first.text_sha256);
  });

  it('says under a new version id that the estimate is non-binding and an order costs money (AUT-3885)', () => {
    const block = buildWorkshopEstimateLegalBlock({
      freeOfCharge: false,
      validUntilLabel: '24.10.2026',
    });

    expect(block.text_version).toBe('kv-legal-de-v2');
    expect(block.paragraphs[0]).toContain('unverbindlich');
    expect(block.paragraphs[0]).toContain('zahlungspflichtig');
  });

  it('translates the block, ends with the one translation notice and keeps its own checksum (AUT-3884)', () => {
    const params = { freeOfCharge: true, validUntilLabel: '24.10.2026, 10:00' };
    const de = buildWorkshopEstimateLegalBlock(params);
    const en = buildWorkshopEstimateLegalBlockEn(params);

    expect(en.text_version).toBe('kv-legal-en-v2');
    expect(en.text_sha256).not.toBe(de.text_sha256);
    expect(en.paragraphs).toHaveLength(de.paragraphs.length + 1);
    expect(en.paragraphs.at(-1)).toBe(
      createPdfTranslator('en')('legal.authoritativeGermanNotice'),
    );
    expect(en.paragraphs.at(-1)).toContain(
      'will not be to your disadvantage as a consumer',
    );
  });

  it('writes the month out in English, so 3 January cannot read as 1 March (AUT-3884)', () => {
    const instant = new Date('2027-01-03T17:00:00.000Z');

    expect(formatWorkshopEstimateValidUntil(instant, 'en')).toBe(
      '3 January 2027, 18:00 (Vienna time)',
    );
    expect(formatWorkshopEstimateValidUntil(instant)).toBe('03.01.2027, 18:00');
  });
});
