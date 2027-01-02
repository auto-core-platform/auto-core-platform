import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  RZL_SAMPLE_CREATED_AT,
  RZL_SAMPLE_DATE_FROM,
  RZL_SAMPLE_DATE_TO,
  rzlSampleProfile,
  rzlSampleRows,
} from './fixtures/rzl-sample-export.fixture.js';
import { serializeRzlFibuImport } from './rzl-fibu-import.serializer.js';

function cents(amount: string): number {
  return Math.round(Number.parseFloat(amount.replace(',', '.')) * 100);
}

/** Net plus tax of the counter lines per USt-Schluessel, signed by side (Haben positive). */
function signedCentsByCode(csvText: string): Map<string, number> {
  const totals = new Map<string, number>();
  for (const line of csvText.trimEnd().split('\r\n')) {
    const fields = line.split(';');
    const [soll, haben, tax] = [fields[6], fields[7], fields[8]].map(cents);
    const code = fields[16];
    // Counter lines only: the debtor lines carry the gross on an account 2000.
    if (fields[0] === '2000') continue;
    totals.set(code, (totals.get(code) ?? 0) + haben - soll + tax);
  }
  return totals;
}

describe('committed RZL sample export', () => {
  const result = serializeRzlFibuImport({
    profile: rzlSampleProfile,
    dateFrom: RZL_SAMPLE_DATE_FROM,
    dateTo: RZL_SAMPLE_DATE_TO,
    createdAt: RZL_SAMPLE_CREATED_AT,
    rows: rzlSampleRows,
  });

  it('matches the committed fixture byte for byte', () => {
    const committed = readFileSync(
      new URL('./fixtures/rzl-sample-export.csv', import.meta.url),
    );
    expect(result.bytes.equals(committed)).toBe(true);
  });

  it('reconciles gross per USt-Schluessel with the frozen net and tax facts', () => {
    const grossByCode = signedCentsByCode(result.csvText);
    const frozenByRate = new Map<string, { net: number; tax: number }>();
    for (const row of rzlSampleRows) {
      const rate = Number(row.taxRate).toFixed(2);
      const sign = row.polarity === 'H' ? -1 : 1;
      const current = frozenByRate.get(rate) ?? { net: 0, tax: 0 };
      frozenByRate.set(rate, {
        net: current.net + sign * cents(row.net),
        tax: current.tax + sign * cents(row.tax),
      });
    }

    const steuercodeByRate: Record<string, string> = {
      '20.00': '20',
      '13.00': '13',
      '10.00': '10',
    };
    for (const [rate, { net, tax }] of frozenByRate) {
      const code = steuercodeByRate[rate];
      expect(grossByCode.get(code)).toBe(net + tax);
    }
    expect(grossByCode.get('20')).toBe(36000);
    expect(grossByCode.get('13')).toBe(3390);
    expect(grossByCode.get('10')).toBe(3300);
  });
});
