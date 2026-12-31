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

  const summarizeSales = (quantities: number[]) =>
    summarizeIssues(
      quantities.map((q) => row(q, TransactionType.SALE_ISSUE)),
      new Date('2026-03-01T00:00:00Z'),
      new Date('2026-04-01T00:00:00Z'),
    );

  it('WHEN sold parts come back before billing THEN their cost leaves the counter issued cost (AUT-4534)', () => {
    const result = summarizeSales([-4, 1, 1]);
    expect(result.counterIssuedCost.toNumber()).toBe(200);
    expect(result.workshopIssuedCost.toNumber()).toBe(0);
  });

  it('WHEN there is only a return THEN it is no latest issue (AUT-4534)', () => {
    expect(summarizeSales([1]).issuesByItem.size).toBe(0);
  });
});
