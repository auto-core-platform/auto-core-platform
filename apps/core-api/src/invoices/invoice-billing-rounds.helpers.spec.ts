import { describe, expect, it } from 'vitest';
import {
  billedLineFilter,
  invoicesOfCurrentRound,
} from './invoice-billing-rounds.helpers.js';

const invoice = (
  id: string,
  round: number,
  lines: string[],
  extra: {
    fully_credited_at?: Date;
    cost_bearer?: 'CUSTOMER' | 'WARRANTY' | 'GOODWILL';
  } = {},
) => ({
  id,
  billing_round: round,
  items: lines.map((line) => ({ workshop_task_line_item_id: line })),
  ...extra,
});

describe('billing rounds (AUT-4049)', () => {
  it('lets a fully credited invoice neither block a draft nor count its lines as billed', () => {
    const order = {
      billing_round: 1,
      invoices: [invoice('a', 0, ['l1'], { fully_credited_at: new Date() })],
    };
    expect(invoicesOfCurrentRound(order)).toEqual([]);
    expect(billedLineFilter(order)('l1')).toBe(false);
  });

  it('leaves only new lines for a supplementary billing', () => {
    const order = { billing_round: 1, invoices: [invoice('a', 0, ['l1'])] };
    const isBilled = billedLineFilter(order);
    expect(invoicesOfCurrentRound(order)).toEqual([]);
    expect([isBilled('l1'), isBilled('l2')]).toEqual([true, false]);
    expect(isBilled('l1', 'WARRANTY')).toBe(true);
  });

  it('bills a credited cost bearer again while the other bearer keeps its part of a shared line', () => {
    const order = {
      billing_round: 1,
      invoices: [
        invoice('c', 0, ['l1'], { cost_bearer: 'CUSTOMER' }),
        invoice('g', 0, ['l1'], {
          cost_bearer: 'GOODWILL',
          fully_credited_at: new Date(),
        }),
      ],
    };
    const isBilled = billedLineFilter(order);
    expect(isBilled('l1', 'CUSTOMER')).toBe(true);
    expect(isBilled('l1', 'GOODWILL')).toBe(false);
  });

  it('does not count the checked draft or a sibling of the same round against its own lines', () => {
    const order = {
      billing_round: 0,
      invoices: [
        invoice('c', 0, ['l1'], { cost_bearer: 'CUSTOMER' }),
        invoice('g', 0, ['l1'], { cost_bearer: 'GOODWILL' }),
      ],
    };
    expect(billedLineFilter(order, 'c')('l1', 'CUSTOMER')).toBe(false);
  });
});
