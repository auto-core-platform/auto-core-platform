import { describe, expect, it, vi } from 'vitest';
import { flagForeignOffers } from './import-undo-foreign-offers.js';
import type {
  ImportUndoEligibility,
  UndoGuardPrismaClient,
} from './import-undo.types.js';

const PARAMS = { tenantId: 't', jobId: 'job-1' };

function arrange(
  otherJobRows: Array<{ catalog_item_id: string }>,
  articleRows: Array<{ catalog_item_id: string; vendor_id: string }>,
) {
  const rows = (result: unknown[]) =>
    vi.fn<(args: unknown) => Promise<unknown[]>>().mockResolvedValue(result);
  const client = {
    catalogPriceHistory: { findMany: rows(otherJobRows) },
    vendorArticle: { findMany: rows(articleRows) },
  };
  const eligibility = new Map<string, ImportUndoEligibility>([
    ['item-1', { status: 'ELIGIBLE' }],
  ]);
  const snapshot = {
    item_id: 'item-1',
    vendor_id: 'own',
    vendor_article_no: 'A',
    previous: null,
    written_cost: 1,
  };
  const run = () =>
    flagForeignOffers(
      client as unknown as UndoGuardPrismaClient,
      PARAMS,
      ['item-1'],
      new Map([['item-1', { vendorSnapshots: [snapshot] }]]),
      eligibility,
    );
  return { client, eligibility, run };
}

describe('undo of a created part that other imports wrote to', () => {
  it.each([
    ['only its own supplier article', [], 'own', 'ELIGIBLE'],
    ["another supplier's article", [], 'other', 'CONFLICT'],
    [
      'a price history entry of another job',
      [{ catalog_item_id: 'item-1' }],
      'own',
      'CONFLICT',
    ],
  ])('WHEN the part has %s THEN its removal is checked', async (...args) => {
    const [, otherJobRows, vendorId, status] = args;
    const { eligibility, run } = arrange(otherJobRows, [
      { catalog_item_id: 'item-1', vendor_id: vendorId },
    ]);

    await run();

    expect(eligibility.get('item-1')?.status).toBe(status);
  });
});
