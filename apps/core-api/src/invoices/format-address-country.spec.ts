import { describe, expect, it } from 'vitest';
import {
  buildEstimateSnapshot,
  buildEstimateSnapshotInput,
} from '../workshop/workshop-estimate.spec.support.js';
import { buildWorkshopEstimateDocument } from '../workshop/workshop-estimate-pdf.document.js';
import { formatAddressCountry } from './format-address-country.js';
import { documentText } from './invoice-pdf.spec.support.js';

const estimateText = (
  snapshot: ReturnType<typeof buildEstimateSnapshot>,
): string =>
  documentText(
    buildWorkshopEstimateDocument({ tenantId: 'tenant-a', snapshot }),
  );

describe('formatAddressCountry', () => {
  it('prints the country name in the document language', () => {
    expect(formatAddressCountry('DE', 'AT', 'de')).toBe('Deutschland');
    expect(formatAddressCountry('de', 'AT', 'en')).toBe('Germany');
  });

  it('prints nothing for the seller country or an empty value', () => {
    expect(formatAddressCountry('AT', 'AT', 'de')).toBe('');
    expect(formatAddressCountry('at', 'AT', 'en')).toBe('');
    expect(formatAddressCountry(null, 'AT', 'de')).toBe('');
    expect(formatAddressCountry('', 'AT', 'de')).toBe('');
  });

  it.each(['Austria', 'Österreich', 'Deutschland (DE)', 'XX1'])(
    'never changes free text %o',
    (text) => {
      expect(formatAddressCountry(text, 'AT', 'de')).toBe(text);
      expect(formatAddressCountry(text, 'AT', 'en')).toBe(text);
    },
  );

  it('keeps an unknown two-letter code as is', () => {
    expect(formatAddressCountry('ZZ', 'AT', 'de')).toBe('ZZ');
  });
});

describe('AUT-2642 estimate PDF country line', () => {
  it('shows the country name on the estimate PDF and omits the domestic one', () => {
    const foreign = buildEstimateSnapshot({
      customer: {
        ...buildEstimateSnapshotInput().customer,
        address_country: 'DE',
      },
    });
    const before = JSON.stringify(foreign);
    expect(estimateText(foreign)).toContain('Deutschland');
    expect(JSON.stringify(foreign)).toBe(before);

    const english = buildEstimateSnapshot({
      documentLocale: 'en',
      customer: {
        ...buildEstimateSnapshotInput().customer,
        address_country: 'DE',
      },
    });
    expect(estimateText(english)).toContain('Germany');

    const domestic = buildEstimateSnapshot();
    expect(estimateText(domestic)).not.toMatch(/\bAT\b/);
  });
});
