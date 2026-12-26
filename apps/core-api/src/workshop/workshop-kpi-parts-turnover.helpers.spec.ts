import { Prisma, TransactionType } from '@prisma/client';
import { summarizeIssues } from './workshop-kpi-parts-turnover.helpers.js';

const at = new Date('2026-03-10T10:00:00Z');
const row = (quantity: number, type: TransactionType) => ({
  item_id: 'item-1',
  quantity: new Prisma.Decimal(quantity),
  type,
  cost_basis: new Prisma.Decimal(100),
  createdAt: at,
});
const summarize = (quantities: number[]) =>
  summarizeIssues(
    quantities.map((q) => row(q, TransactionType.WORKSHOP_CONSUMPTION)),
    new Date('2026-03-01T00:00:00Z'),
    new Date('2026-04-01T00:00:00Z'),
  ).workshopIssuedCost.toNumber();

describe('summarizeIssues (AUT-4681)', () => {
  it('WHEN an issue is undone THEN its cost leaves the workshop issued cost', () => {
    expect(summarize([-1])).toBe(100);
    expect(summarize([-1, 1])).toBe(0);
    expect(summarize([-1, 1, -1])).toBe(100);
  });

  it('WHEN a counter sale row is positive THEN it is not counted', () => {
    const result = summarizeIssues(
      [row(1, TransactionType.SALE_ISSUE)],
      new Date('2026-03-01T00:00:00Z'),
      new Date('2026-04-01T00:00:00Z'),
    );
    expect(result.counterIssuedCost.toNumber()).toBe(0);
    expect(result.issuesByItem.size).toBe(0);
  });
});
