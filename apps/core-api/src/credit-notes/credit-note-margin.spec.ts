import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { createMarginSchemeSnapshotV2 } from '../invoices/margin-scheme-snapshot.spec.support.js';
import {
  assertMarginDraftLines,
  marginReductionTax,
  resolveMarginCredit,
} from './credit-note-margin.js';

const dec = (value: string | number) => new Prisma.Decimal(value);

const reduction = (rate: number, over: Record<string, number> = {}) => {
  const input = {
    salePrice: 16400,
    purchasePrice: 12900,
    priorReductions: 0,
    reduction: 300,
    remainingTax: 1000,
    ...over,
  };
  return marginReductionTax({
    salePrice: dec(input.salePrice),
    purchasePrice: dec(input.purchasePrice),
    taxRate: dec(rate),
    priorReductions: dec(input.priorReductions),
    reduction: dec(input.reduction),
    remainingTax: dec(input.remainingTax),
  }).toFixed(2);
};

describe('marginReductionTax (AUT-2947)', () => {
  it('takes back 50.00 € for 300 € in Austria and 47.90 € in Germany', () => {
    expect(reduction(20)).toBe('50.00');
    expect(reduction(19)).toBe('47.90');
  });

  it('lowers the tax only down to zero when the margin is smaller than the reduction', () => {
    expect(reduction(20, { purchasePrice: 16280 })).toBe('20.00');
    expect(reduction(20, { purchasePrice: 17000 })).toBe('0.00');
    expect(reduction(20, { priorReductions: 3500 })).toBe('0.00');
  });

  it('never takes back more than the tax that is left (old calculation profile)', () => {
    expect(reduction(20, { remainingTax: 12 })).toBe('12.00');
  });
});

describe('assertMarginDraftLines', () => {
  it('allows the full credit and amount lines, and rejects a quantity split', () => {
    expect(() => assertMarginDraftLines([{}], true)).not.toThrow();
    expect(() =>
      assertMarginDraftLines([{ netAmount: dec(300) }], false),
    ).not.toThrow();
    expect(() => assertMarginDraftLines([{}], false)).toThrow(
      'full credit or a price reduction',
    );
  });
});

describe('resolveMarginCredit', () => {
  const original = createMarginSchemeSnapshotV2('AT');
  const invoice = { id: 'inv-1', vehicle_id: 'veh-1', vehicle_sale_id: 'vs-1' };

  function db(
    prior: unknown[] = [],
    ledger: unknown[] = [],
    writtenOff: { amount: Prisma.Decimal; tax: Prisma.Decimal } | null = null,
  ) {
    return {
      invoiceWriteOff: {
        // The bad-debt query (with a reason filter) finds none: these are Skonto write-offs.
        aggregate: vi.fn((query: { where: { reason?: unknown } }) =>
          Promise.resolve({
            _sum: query.where.reason ? {} : (writtenOff ?? {}),
          }),
        ),
      },
      creditNote: {
        findMany: vi.fn<() => Promise<unknown>>().mockResolvedValue(prior),
      },
      vehicleLedgerEntry: {
        findMany: vi.fn<() => Promise<unknown>>().mockResolvedValue(ledger),
      },
    } as never;
  }

  const resolve = (
    client: never,
    gross: number,
    isFullCredit = false,
    snapshot = original,
  ) =>
    resolveMarginCredit(client, {
      tenantId: 'tenant-1',
      invoice,
      originalSnapshot: snapshot,
      gross: dec(gross),
      isFullCredit,
    });

  const booked = (entry_type: string, amount: number, sale: string | null) => ({
    entry_type,
    amount: dec(amount),
    createdAt: new Date(entry_type === 'SALE' ? 2 : 1),
    reversal_of_id: null,
    vehicle_sale_id: sale,
  });

  it('computes an old-profile invoice with the recorded purchase price', async () => {
    const ledger = [
      booked('PURCHASE', 10000, null),
      booked('SALE', -12000, 'vs-1'),
    ];
    await expect(resolve(db([], ledger), 300)).resolves.toMatchObject({
      margin_tax: '50.00',
      calculation_profile: 'vehicle-margin-v1',
    });
  });

  it('rejects a reduction without a recorded purchase price', async () => {
    await expect(resolve(db(), 300)).rejects.toMatchObject({
      response: { code: 'CREDIT_MARGIN_PURCHASE_PRICE_MISSING' },
    });
  });

  it('gives the full credit after a reduction the tax that is left, without needing a price', async () => {
    const prior = [
      { total_gross: dec(300), snapshot: { margin: { margin_tax: '50.00' } } },
    ];
    await expect(resolve(db(prior), 14700, true)).resolves.toMatchObject({
      margin_tax: '450.00',
    });
  });

  it('counts a standing write-off as tax already taken back (AUT-2915)', async () => {
    const writtenOff = { amount: dec(300), tax: dec(50) };
    await expect(
      resolve(db([], [], writtenOff), 14700, true),
    ).resolves.toMatchObject({ margin_tax: '450.00' });
  });

  it('rejects more than the rest of the invoice', async () => {
    const prior = [{ total_gross: dec(14900), snapshot: null }];
    await expect(resolve(db(prior), 101)).rejects.toMatchObject({
      response: { code: 'CREDIT_LIMIT_EXCEEDED' },
    });
  });

  it('rejects a reduction on a margin invoice without margin facts', async () => {
    const snapshot = { ...original, margin: undefined };
    await expect(resolve(db(), 300, false, snapshot)).rejects.toMatchObject({
      response: { code: 'UNSUPPORTED_TAX_PROFILE' },
    });
    await expect(resolve(db(), 300, true, snapshot)).resolves.toBeNull();
  });
});
