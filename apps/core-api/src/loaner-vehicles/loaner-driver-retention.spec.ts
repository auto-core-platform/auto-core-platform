import { describe, expect, it } from 'vitest';
import { LegalEntityCountry } from '@prisma/client';
import { loanerDriverRetentionEnd } from './loaner-driver-retention.js';

const entity = (country_iso: LegalEntityCountry, months?: number) => ({
  country_iso,
  loaner_driver_retention_months: months ?? null,
});

describe('loanerDriverRetentionEnd', () => {
  const returned = new Date('2026-03-15T14:30:00.000Z');

  it('keeps 13 months in Austria and 12 months in Germany', () => {
    expect(loanerDriverRetentionEnd(returned, entity('AT')).toISOString()).toBe(
      '2027-04-15T14:30:00.000Z',
    );
    expect(loanerDriverRetentionEnd(returned, entity('DE')).toISOString()).toBe(
      '2027-03-15T14:30:00.000Z',
    );
  });

  it('uses the configured months of the legal entity', () => {
    expect(
      loanerDriverRetentionEnd(returned, entity('AT', 36)).toISOString(),
    ).toBe('2029-03-15T14:30:00.000Z');
  });

  it('ends on the last day when the target month is shorter', () => {
    expect(
      loanerDriverRetentionEnd(
        new Date('2027-01-31T10:00:00.000Z'),
        entity('AT'),
      ).toISOString(),
    ).toBe('2028-02-29T10:00:00.000Z');
  });
});
