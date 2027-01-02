import { describe, expect, it } from 'vitest';
import {
  contractFieldData,
  warrantyExclusionData,
} from './vehicle-sale.contract-fields.js';

describe('contractFieldData', () => {
  it('writes only the sent fields and stores blank texts as null', () => {
    expect(
      contractFieldData({
        known_defects: '  Kratzer am Heck  ',
        oral_promises: '   ',
        eu_warranty_notice_shown: true,
        previous_owner_count: 0,
      }),
    ).toEqual({
      known_defects: 'Kratzer am Heck',
      oral_promises: null,
      eu_warranty_notice_shown: true,
      previous_owner_count: 0,
    });
    expect(contractFieldData({})).toEqual({});
  });
});

describe('warrantyExclusionData', () => {
  const business = {
    stored: false,
    buyerType: 'COMPANY' as const,
    buyerIsConsumer: false,
  };

  it('stores the exclusion for a business buyer', () => {
    expect(warrantyExclusionData({ ...business, requested: true })).toEqual({
      warranty_excluded: true,
    });
  });

  it.each([
    ['a private customer', { buyerType: 'PRIVATE' as const }],
    ['a company buying as a consumer', { buyerIsConsumer: true }],
  ])('refuses the exclusion for %s', (_label, buyer) => {
    expect(() =>
      warrantyExclusionData({ ...business, ...buyer, requested: true }),
    ).toThrow('nur bei Firmenkunden');
  });

  it('drops a stored exclusion once the buyer is a consumer', () => {
    expect(
      warrantyExclusionData({
        requested: undefined,
        stored: true,
        buyerType: 'PRIVATE',
        buyerIsConsumer: true,
      }),
    ).toEqual({ warranty_excluded: false });
  });
});
