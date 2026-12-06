import { Prisma } from '@prisma/client';
import { UI_AUDIT_BINS } from './ui-audit-bins.js';
import {
  UI_AUDIT_STAGED_PICKS,
  UI_AUDIT_TOTES_PER_SITE,
  reservableQuantity,
  toteCodes,
} from './ui-audit-picking.js';

const d = (value: number) => new Prisma.Decimal(value);

describe('ui-audit-picking', () => {
  it('gives each site five distinct totes', () => {
    for (const site of ['main', 'graz'] as const) {
      const codes = toteCodes(site);
      expect(codes).toHaveLength(UI_AUDIT_TOTES_PER_SITE);
      expect(new Set(codes).size).toBe(codes.length);
    }
    expect(toteCodes('main')).not.toEqual(toteCodes('graz'));
  });

  it('reserves the whole line when stock covers it', () => {
    expect(reservableQuantity(d(2), d(0), d(4)).toString()).toBe('2');
  });

  it('reserves only the free quantity and leaves a Fehlmenge', () => {
    expect(reservableQuantity(d(5), d(0), d(4)).toString()).toBe('4');
  });

  it('reserves nothing without free stock or when the line is covered', () => {
    expect(reservableQuantity(d(2), d(0), d(0)).toString()).toBe('0');
    expect(reservableQuantity(d(2), d(2), d(4)).toString()).toBe('0');
  });

  it('stages only into Vienna totes and from parts that stock a Vienna bin', () => {
    const viennaCodes = new Set(toteCodes('main'));
    const viennaSkus = new Set(
      UI_AUDIT_BINS.filter((bin) => bin.site === 'main').flatMap((bin) =>
        bin.stock.map((entry) => entry.sku),
      ),
    );
    for (const pick of UI_AUDIT_STAGED_PICKS) {
      expect(viennaCodes.has(pick.toteCode)).toBe(true);
      expect(viennaSkus.has(pick.sku)).toBe(true);
    }
  });

  it('stocks the workshop parts of WO-03/04 on Vienna bins', () => {
    const skus = UI_AUDIT_BINS.filter((bin) => bin.site === 'main').flatMap(
      (bin) => bin.stock.map((entry) => entry.sku),
    );
    expect(skus).toEqual(expect.arrayContaining(['BP-1014-ZF', 'OF-1013-CON']));
  });
});
