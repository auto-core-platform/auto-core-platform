import { describe, expect, it } from 'vitest';
import {
  isOnlineOrderAllowed,
  isVehicleInShop,
  needsIntakeQuestion,
  type OnlineOrderFacts,
} from './workshop-estimate-online-order.js';

const PHONE_ORDER: OnlineOrderFacts = {
  status: 'INTAKE',
  vehicle_handed_over_at: null,
  intake_channel: null,
  check_in: null,
};

const IN_SHOP: Array<[string, Partial<OnlineOrderFacts>]> = [
  ['a completed vehicle intake', { check_in: { status: 'COMPLETED' } }],
  ['work in progress', { status: 'IN_PROGRESS' }],
  ['a completed order', { status: 'COMPLETED' }],
  ['an invoiced order', { status: 'INVOICED' }],
  ['a handed-over car', { vehicle_handed_over_at: new Date(0) }],
];

describe('online order rules (AUT-3885)', () => {
  it.each(IN_SHOP)(
    'WHEN the order has %s THEN nothing is asked and the order button stays',
    (_label, facts) => {
      const order = {
        ...PHONE_ORDER,
        ...facts,
        intake_channel: 'REMOTE_ONLY' as const,
      };

      expect(isVehicleInShop(order)).toBe(true);
      expect(
        needsIntakeQuestion('PRIVATE', { ...order, intake_channel: null }),
      ).toBe(false);
      expect(isOnlineOrderAllowed('PRIVATE', order)).toBe(true);
    },
  );

  it.each([
    ['INTAKE alone', {}],
    ['a scheduled order', { status: 'SCHEDULED' as const }],
    ['a draft vehicle intake', { check_in: { status: 'DRAFT' as const } }],
  ])(
    'WHEN there is only %s THEN the private customer is asked about',
    (_label, facts) => {
      const order = { ...PHONE_ORDER, ...facts };

      expect(isVehicleInShop(order)).toBe(false);
      expect(needsIntakeQuestion('PRIVATE', order)).toBe(true);
    },
  );

  it('WHEN the answer is stored THEN it is not asked again and only REMOTE_ONLY blocks', () => {
    for (const answer of ['IN_PERSON', 'REMOTE_ONLY'] as const) {
      const order = { ...PHONE_ORDER, intake_channel: answer };
      expect(needsIntakeQuestion('PRIVATE', order)).toBe(false);
      expect(isOnlineOrderAllowed('PRIVATE', order)).toBe(
        answer === 'IN_PERSON',
      );
    }
  });

  it('WHEN the customer is a company THEN nothing is asked and nothing blocks', () => {
    expect(needsIntakeQuestion('COMPANY', PHONE_ORDER)).toBe(false);
    expect(
      isOnlineOrderAllowed('COMPANY', {
        ...PHONE_ORDER,
        intake_channel: 'REMOTE_ONLY',
      }),
    ).toBe(true);
  });
});
