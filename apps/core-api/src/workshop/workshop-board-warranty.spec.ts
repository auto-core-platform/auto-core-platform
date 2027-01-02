import { describe, expect, it } from 'vitest';
import { isWarrantyOrder } from './workshop-board-warranty.js';

describe('isWarrantyOrder (AUT-3741)', () => {
  it('is true for a warranty task', () => {
    expect(
      isWarrantyOrder([{ cost_bearer: 'WARRANTY', line_items: [] }]),
    ).toBe(true);
  });

  it('is true for a single warranty line in a customer task', () => {
    expect(
      isWarrantyOrder([
        { cost_bearer: 'CUSTOMER', line_items: [{ cost_bearer: 'WARRANTY' }] },
      ]),
    ).toBe(true);
  });

  it('is false for customer, goodwill and internal work and without tasks', () => {
    expect(
      isWarrantyOrder([
        { cost_bearer: 'CUSTOMER', line_items: [{ cost_bearer: null }] },
        { cost_bearer: 'GOODWILL', line_items: [] },
        { cost_bearer: 'INTERNAL', line_items: [] },
      ]),
    ).toBe(false);
    expect(isWarrantyOrder([])).toBe(false);
  });
});
