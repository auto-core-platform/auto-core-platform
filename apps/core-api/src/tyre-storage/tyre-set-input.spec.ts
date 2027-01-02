import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { assertTyreSetInput, normalizeTyreSetLabel } from './tyre-set-input.js';

const NOW = new Date('2026-06-15T10:00:00.000Z');

function codeOf(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    if (error instanceof BadRequestException) {
      return (error.getResponse() as { code: string }).code;
    }
    throw error;
  }
  return null;
}

describe('tyre set input validation', () => {
  it('trims the label', () => {
    expect(normalizeTyreSetLabel('  Winter  ')).toBe('Winter');
  });

  it.each(['', '   ', '\t\n'])('rejects blank label %j', (label) => {
    expect(codeOf(() => assertTyreSetInput({ label }, NOW))).toBe(
      'TYRE_SET_LABEL_REQUIRED',
    );
  });

  it('rejects DOT codes that are not a production date', () => {
    expect(codeOf(() => assertTyreSetInput({ dotCodes: ['xx'] }, NOW))).toBe(
      'TYRE_DOT_INVALID_FORMAT',
    );
    expect(codeOf(() => assertTyreSetInput({ dotCodes: ['9999'] }, NOW))).toBe(
      'TYRE_DOT_INVALID_WEEK',
    );
    expect(codeOf(() => assertTyreSetInput({ dotCodes: ['5299'] }, NOW))).toBe(
      'TYRE_DOT_FUTURE_DATE',
    );
  });

  it('accepts valid and blank placeholder DOT codes', () => {
    expect(
      codeOf(() =>
        assertTyreSetInput({ dotCodes: ['2319', 'DOT XYZ 1020', ''] }, NOW),
      ),
    ).toBeNull();
  });

  it('rejects a swap date before today but accepts today and later', () => {
    expect(
      codeOf(() => assertTyreSetInput({ plannedSwapOn: '2019-01-01' }, NOW)),
    ).toBe('TYRE_SET_SWAP_DATE_PAST');
    expect(
      codeOf(() => assertTyreSetInput({ plannedSwapOn: '2026-06-14' }, NOW)),
    ).toBe('TYRE_SET_SWAP_DATE_PAST');
    expect(
      codeOf(() => assertTyreSetInput({ plannedSwapOn: '2026-06-15' }, NOW)),
    ).toBeNull();
    expect(
      codeOf(() => assertTyreSetInput({ plannedSwapOn: null }, NOW)),
    ).toBeNull();
  });
});

describe('planned swap date against the local day (AUT-4469)', () => {
  it.each([
    ['winter, first of the month', '2026-01-31T23:30:00.000Z', '2026-02-01'],
    ['summer, first of the month', '2026-06-30T22:30:00.000Z', '2026-07-01'],
  ])(
    'rejects yesterday and accepts today at 00:30 in %s',
    (_name, at, today) => {
      const now = new Date(at);
      const yesterday = new Date(Date.parse(today) - 86_400_000)
        .toISOString()
        .slice(0, 10);
      expect(
        codeOf(() => assertTyreSetInput({ plannedSwapOn: yesterday }, now)),
      ).toBe('TYRE_SET_SWAP_DATE_PAST');
      expect(
        codeOf(() => assertTyreSetInput({ plannedSwapOn: today }, now)),
      ).toBeNull();
    },
  );
});
