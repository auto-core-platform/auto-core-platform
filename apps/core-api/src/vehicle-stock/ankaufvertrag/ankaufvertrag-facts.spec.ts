import { describe, expect, it } from '@jest/globals';
import {
  assertNoAccountNumber,
  containsIban,
} from './ankaufvertrag-account-number.js';
import { resolveAnkaufvertragFacts } from './ankaufvertrag-facts.js';
import { contractPurchase } from './ankaufvertrag.spec.support.js';

describe('resolveAnkaufvertragFacts', () => {
  it.each([
    [
      'a trade-in',
      { acquisition_kind: 'TRADE_IN' },
      'PURCHASE_CONTRACT_UNAVAILABLE',
    ],
    [
      'a cancelled purchase',
      { status: 'CANCELLED' },
      'PURCHASE_CONTRACT_UNAVAILABLE',
    ],
    ['no seller', { customer: null }, 'PURCHASE_CONTRACT_SELLER_REQUIRED'],
    ['no VIN', { vin: ' ' }, 'PURCHASE_CONTRACT_VIN_REQUIRED'],
    ['no mileage', { mileage: null }, 'PURCHASE_CONTRACT_MILEAGE_REQUIRED'],
    [
      'no way of payment',
      { payment_way: null },
      'PURCHASE_CONTRACT_DETAILS_REQUIRED',
    ],
    [
      'an unanswered loan question',
      { loan_open: null },
      'PURCHASE_CONTRACT_DETAILS_REQUIRED',
    ],
    [
      'an open loan without bank and amount',
      { loan_open: true },
      'PURCHASE_CONTRACT_LOAN_INCOMPLETE',
    ],
  ])('refuses %s', (_label, overrides, code) => {
    expect(() =>
      resolveAnkaufvertragFacts(contractPurchase(overrides)),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code }),
      }),
    );
  });

  it('refuses a dealership outside Austria and Germany', () => {
    expect(() => resolveAnkaufvertragFacts(contractPurchase({}, 'CH'))).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'PURCHASE_CONTRACT_COUNTRY_UNSUPPORTED',
        }),
      }),
    );
  });

  it('treats a company customer as a business seller', () => {
    const { facts } = resolveAnkaufvertragFacts(
      contractPurchase({
        customer: {
          type: 'COMPANY',
          company_name: 'Beispiel OG',
          first_name: 'Max',
          last_name: 'Muster',
          vat_id: 'ATU99999999',
        },
      }),
    );
    expect(facts.seller).toMatchObject({
      business: true,
      name: 'Beispiel OG',
      vat_id: 'ATU99999999',
    });
  });
});

describe('bank account numbers in free text', () => {
  it('finds an IBAN with or without spaces', () => {
    expect(containsIban('Konto AT61 1904 3002 3457 3201 bitte')).toBe(true);
    expect(containsIban('de89370400440532013000')).toBe(true);
  });

  it('leaves ordinary text and wrong check digits alone', () => {
    expect(containsIban('Teil AB12 3456 7890 1234 getauscht')).toBe(false);
    expect(containsIban('Heckschaden 2023, repariert')).toBe(false);
  });

  it('refuses the value', () => {
    expect(() => assertNoAccountNumber([null, 'AT611904300234573201'])).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'PURCHASE_CONTRACT_ACCOUNT_NUMBER',
        }),
      }),
    );
  });
});
