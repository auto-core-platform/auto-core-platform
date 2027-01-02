import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { UI_AUDIT_BINS } from './ui-audit-bins.js';
import {
  UI_AUDIT_STAGED_PICKS,
  UI_AUDIT_TOTES_PER_SITE,
  openPickLinesWhere,
  reservableQuantity,
  shortageQuantity,
  toteCodes,
} from './ui-audit-picking.js';
import { UI_AUDIT_REQUISITION_ORDER } from './ui-audit-requisition.js';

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

  it.each([
    {
      name: 'whole line when stock covers it',
      line: 2,
      reserved: 0,
      free: 4,
      want: '2',
    },
    {
      name: 'only the free quantity (Fehlmenge remains)',
      line: 5,
      reserved: 0,
      free: 4,
      want: '4',
    },
    {
      name: 'nothing without free stock',
      line: 2,
      reserved: 0,
      free: 0,
      want: '0',
    },
    {
      name: 'nothing when the line is covered',
      line: 2,
      reserved: 2,
      free: 4,
      want: '0',
    },
  ])('reserves $name', ({ line, reserved, free, want }) => {
    expect(reservableQuantity(d(line), d(reserved), d(free)).toString()).toBe(
      want,
    );
  });

  it.each([
    { line: 5, free: 10, want: '11' },
    { line: 5, free: 2, want: '5' },
    { line: 5, free: 4, want: '5' },
  ])(
    'raises a $line line above $free free units: $want',
    ({ line, free, want }) => {
      expect(shortageQuantity(d(line), d(free)).toString()).toBe(want);
    },
  );

  it('stages only into Vienna totes', () => {
    const viennaCodes = new Set(toteCodes('main'));
    for (const pick of UI_AUDIT_STAGED_PICKS) {
      expect(viennaCodes.has(pick.toteCode)).toBe(true);
    }
  });

  it('stocks every staged part on a Vienna bin', () => {
    const skus = new Set(
      UI_AUDIT_BINS.filter((bin) => bin.site === 'main').flatMap((bin) =>
        bin.stock.map((entry) => entry.sku),
      ),
    );
    for (const pick of UI_AUDIT_STAGED_PICKS) {
      expect(skus.has(pick.sku)).toBe(true);
    }
  });

  it('leaves the requisition line out of the ON_HAND reservations, with or without a reservation (idempotent re-run)', () => {
    const where = openPickLinesWhere('t1', 's1', {
      [UI_AUDIT_REQUISITION_ORDER.orderKey]: 'order-11',
    });
    expect(where).toMatchObject({
      tenant_id: 't1',
      parts_reservations: { none: { kind: 'REQUISITION' } },
      NOT: {
        catalog_item: { sku: UI_AUDIT_REQUISITION_ORDER.sku },
        workshop_task: { workshop_order_id: 'order-11' },
      },
    });
  });

  it('adds no exclusion when the requisition order is not seeded', () => {
    expect(openPickLinesWhere('t1', 's1', {})).not.toHaveProperty('NOT');
  });
});
