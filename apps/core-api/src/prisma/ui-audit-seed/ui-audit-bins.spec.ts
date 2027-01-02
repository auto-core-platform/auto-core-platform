import { describe, expect, it } from 'vitest';
import {
  UI_AUDIT_BINS,
  missingBinStock,
  type UiAuditBinSpec,
} from './ui-audit-bins.js';

describe('ui-audit-bins', () => {
  it('gives every seed site at least two bins that hold stock', () => {
    for (const site of ['main', 'graz'] as const) {
      const stocked = UI_AUDIT_BINS.filter(
        (bin) => bin.site === site && bin.stock.length > 0,
      );
      expect(stocked.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('stocks at least one part at both sites, so a transfer works in either direction', () => {
    const skusAt = (site: UiAuditBinSpec['site']) =>
      new Set(
        UI_AUDIT_BINS.filter((bin) => bin.site === site).flatMap((bin) =>
          bin.stock.map((entry) => entry.sku),
        ),
      );
    const main = skusAt('main');
    expect([...skusAt('graz')].some((sku) => main.has(sku))).toBe(true);
  });

  it('uses unique bin codes per site', () => {
    const keys = UI_AUDIT_BINS.map((bin) => `${bin.site}:${bin.code}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('returns only the bin stock that is not booked yet', () => {
    const bin: UiAuditBinSpec = {
      site: 'main',
      warehouseCode: 'WH-VIE-01',
      code: 'WH-VIE-01-A01',
      name: 'Regal A, Fach 01',
      stock: [
        { sku: 'OF-1', quantity: 5 },
        { sku: 'BP-2', quantity: 3 },
      ],
    };
    expect(missingBinStock(bin, new Set())).toEqual(bin.stock);
    expect(missingBinStock(bin, new Set(['OF-1']))).toEqual([
      { sku: 'BP-2', quantity: 3 },
    ]);
    expect(missingBinStock(bin, new Set(['OF-1', 'BP-2']))).toEqual([]);
  });
});
