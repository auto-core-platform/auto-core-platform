import { describe, expect, it } from 'vitest';
import { assertBuyerNotBlockedForInvoicing } from './vehicle-sale.guards.js';

describe('assertBuyerNotBlockedForInvoicing', () => {
  it.each(['INVOICING', 'ALL'] as const)('refuses %s', (block_level) => {
    expect(() => assertBuyerNotBlockedForInvoicing({ block_level })).toThrow(
      'Customer is blocked for invoicing.',
    );
  });

  it.each(['NONE', null] as const)('allows %s', (block_level) => {
    expect(() =>
      assertBuyerNotBlockedForInvoicing({ block_level }),
    ).not.toThrow();
  });
});
