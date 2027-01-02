import { describe, expect, it } from 'vitest';
import { Prisma, WorkshopLineItemType } from '@prisma/client';
import {
  approvalHints,
  bearerForCustomerShare,
  changedShares,
  keptAtShopPrice,
  daysUntil,
  hasExpiredApproval,
  proposeShares,
  supersededIds,
  type HintInput,
} from './warranty-approval.rules.js';

const dec = (value: number | string) => new Prisma.Decimal(value);

function line(id: string, type: WorkshopLineItemType, net: number | string) {
  return { lineItemId: id, type, netAmount: dec(net) };
}

const terms = (max: number | null = null) => ({
  status: 'APPROVED_IN_PART' as const,
  partsSharePct: dec(70),
  laborSharePct: dec(50),
  maxAmountNet: max === null ? null : dec(max),
});

describe('proposeShares', () => {
  it('splits 3,000.00 at 70 % parts and 50 % labour to the cent', () => {
    const proposal = proposeShares(terms(), [
      line('part', 'PART', '2000.00'),
      line('labor', 'LABOR', '1000.00'),
    ]);

    expect(proposal.manufacturerNet.toFixed(2)).toBe('1900.00');
    expect(proposal.restNet.toFixed(2)).toBe('1100.00');
    expect(proposal.overMaximumNet.toFixed(2)).toBe('0.00');
    expect(proposal.lines.map((l) => l.customerSharePct.toFixed(2))).toEqual([
      '30.00',
      '50.00',
    ]);
  });

  it('keeps manufacturer and rest adding up to the work on odd cents', () => {
    const proposal = proposeShares(terms(), [
      line('part', 'PART', '33.35'),
      line('fee', 'FEE', '0.05'),
    ]);

    // 33.35 * 30 % = 10.005 -> 10.01 customer; a fee takes the labour share.
    expect(proposal.manufacturerNet.toFixed(2)).toBe('23.36');
    expect(proposal.restNet.toFixed(2)).toBe('10.04');
    expect(proposal.workNet.toFixed(2)).toBe('33.40');
  });

  it('shrinks the shares above the maximum and names the difference', () => {
    const proposal = proposeShares(terms(3000), [
      line('part', 'PART', '2400.00'),
      line('labor', 'LABOR', '1000.00'),
    ]);

    expect(proposal.workNet.toFixed(2)).toBe('3400.00');
    expect(proposal.overMaximumNet.toFixed(2)).toBe('400.00');
    // At most the approved shares of 3000/3400 of each line, never more.
    const uncapped = dec(2400 * 0.7 + 1000 * 0.5);
    const cap = uncapped.times(3000).div(3400);
    expect(proposal.manufacturerNet.lte(cap)).toBe(true);
    expect(proposal.manufacturerNet.gt(cap.minus(1))).toBe(true);
  });

  it('gives the manufacturer nothing for a refusal', () => {
    const proposal = proposeShares({ ...terms(), status: 'REFUSED' }, [
      line('part', 'PART', '10.00'),
    ]);

    expect(proposal.manufacturerNet.toFixed(2)).toBe('0.00');
    expect(proposal.restNet.toFixed(2)).toBe('10.00');
  });
});

describe('bearerForCustomerShare', () => {
  it.each([
    ['KULANZ', 100, 'CUSTOMER', null],
    ['GARANTIE', 0, 'WARRANTY', null],
    ['GEWAEHRLEISTUNG', 0, 'WARRANTY', null],
    ['KULANZ', 0, 'GOODWILL', '0'],
    ['GARANTIE', 30, 'GOODWILL', '30'],
  ] as const)('%s with %i % customer share', (type, pct, bearer, share) => {
    const result = bearerForCustomerShare(type, dec(pct));

    expect(result.costBearer).toBe(bearer);
    expect(result.customerSharePct?.toString() ?? null).toBe(share);
  });
});

describe('approvalHints', () => {
  const base: HintInput = {
    status: 'APPROVED',
    orderStatus: 'INTAKE',
    superseded: false,
    claimed: false,
    validUntil: '2027-01-10',
    today: '2027-01-01',
    overMaximum: false,
  };

  it.each([
    ['2027-01-05', []],
    ['2027-01-04', ['ENDS_SOON']],
    ['2027-01-01', ['ENDS_SOON']],
    ['2026-12-31', ['EXPIRED']],
  ])('valid until %s on 2027-01-01', (validUntil, expected) => {
    expect(approvalHints({ ...base, validUntil })).toEqual(expected);
  });

  it('warns while the answer is missing, more so once work started', () => {
    const asked = { ...base, status: 'ASKED' as const, validUntil: null };

    expect(approvalHints(asked)).toEqual(['AWAITING_ANSWER']);
    expect(approvalHints({ ...asked, orderStatus: 'IN_PROGRESS' })).toEqual([
      'WORK_STARTED_WITHOUT_ANSWER',
    ]);
  });

  it('is silent for billed orders and replaced requests', () => {
    const expired = { ...base, validUntil: '2026-01-01', overMaximum: true };

    expect(approvalHints({ ...expired, orderStatus: 'INVOICED' })).toEqual([]);
    expect(approvalHints({ ...expired, superseded: true })).toEqual([]);
    expect(approvalHints(expired)).toEqual(['EXPIRED', 'OVER_MAXIMUM']);
  });

  it('drops the validity hint once a claim was made', () => {
    expect(
      approvalHints({ ...base, validUntil: '2026-01-01', claimed: true }),
    ).toEqual([]);
  });

  it('counts calendar days', () => {
    expect(daysUntil('2027-03-29', '2027-03-27')).toBe(2);
  });
});

describe('replaced requests', () => {
  const expired = {
    id: 'first',
    status: 'APPROVED' as const,
    previous_request_id: null,
    valid_until: new Date('2026-01-01'),
    claims: [],
  };

  it('keeps the old approval until the higher one is approved', () => {
    const waiting = {
      ...expired,
      id: 'second',
      status: 'ASKED' as const,
      previous_request_id: 'first',
      valid_until: null,
    };

    expect(supersededIds([expired, waiting]).size).toBe(0);
    expect(hasExpiredApproval('INTAKE', [expired, waiting], '2027-01-01')).toBe(
      true,
    );

    const approved = {
      ...waiting,
      status: 'APPROVED' as const,
      valid_until: new Date('2027-02-01'),
    };
    expect(
      hasExpiredApproval('INTAKE', [expired, approved], '2027-01-01'),
    ).toBe(false);
  });
});

describe('changedShares (AUT-4749)', () => {
  const share = (costBearer: 'WARRANTY' | 'GOODWILL', pct: number | null) => ({
    lineItemId: 'part',
    costBearer,
    customerSharePct: pct === null ? null : dec(pct),
  });

  it.each([
    ['a share worked out from the new price', 13.05, 20, 1],
    ['the same share', 20, 20, 0],
    ['a shared line that fits the maximum at its new price', 5, 0, 1],
    ['a whole line that now exceeds the maximum', null, 5, 1],
  ])('%s', (_name, before, after, count) => {
    const of = (pct: number | null) =>
      share(pct === null ? 'WARRANTY' : 'GOODWILL', pct);

    expect(changedShares([of(before)], [of(after)])).toHaveLength(count);
  });

  it('keeps the price of the lines that stop being shared', () => {
    const share = (lineItemId: string, pct: number) => ({
      lineItemId,
      costBearer: 'GOODWILL' as const,
      customerSharePct: dec(pct),
    });
    const applied = [share('was-shared', 10), share('was-whole', 0)];
    const next = [share('was-shared', 0), share('was-whole', 5)];

    expect([...keptAtShopPrice(applied, next)]).toEqual(['was-shared']);
  });
});
