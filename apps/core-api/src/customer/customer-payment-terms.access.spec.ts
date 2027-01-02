import { describe, expect, it } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import {
  assertCanChangeCustomerPaymentTerms,
  withImpliedPaymentMode,
  withoutUnpermittedPaymentTerms,
} from './customer-payment-terms.access.js';

const STORED = { payment_terms_days: 30, payment_terms_text: 'Netto 30' };

describe('assertCanChangeCustomerPaymentTerms (AUT-2827)', () => {
  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'])('lets %s change both', (role) => {
    expect(() =>
      assertCanChangeCustomerPaymentTerms(
        { payment_terms_days: 90, payment_terms_text: null },
        STORED,
        role,
      ),
    ).not.toThrow();
  });

  it.each(['SALES', 'DEMO', 'TECH', 'API_KEY', undefined])(
    'refuses %s with CUSTOMER_PAYMENT_TERMS_FORBIDDEN',
    (role) => {
      for (const write of [
        { payment_terms_days: 90 },
        { payment_terms_days: null },
        { payment_terms_text: 'Netto 90' },
      ]) {
        expect(() =>
          assertCanChangeCustomerPaymentTerms(write, STORED, role),
        ).toThrow(ForbiddenException);
      }
    },
  );

  it.each([
    ['nothing sent', {}, STORED],
    ['stored values sent back', STORED, STORED],
    [
      'untrimmed stored text',
      { payment_terms_text: 'Netto 30' },
      { payment_terms_text: ' Netto 30 ' },
    ],
    [
      'empty terms on create',
      { payment_terms_days: null, payment_terms_text: '' },
      {},
    ],
  ])('passes without the permission: %s', (_name, write, stored) => {
    expect(() =>
      assertCanChangeCustomerPaymentTerms(write, stored, 'SALES'),
    ).not.toThrow();
  });
});

describe('withoutUnpermittedPaymentTerms', () => {
  const write = {
    payment_terms_days: 14,
    payment_terms_text: 'netto',
    phone: '1',
  };

  it('drops the terms from a SALES write and keeps them for ACCOUNTING', () => {
    expect(withoutUnpermittedPaymentTerms(write, 'SALES')).toEqual({
      phone: '1',
    });
    expect(withoutUnpermittedPaymentTerms(write, 'ACCOUNTING')).toEqual(write);
  });
});

describe('withImpliedPaymentMode', () => {
  const stored = { payment_terms_days: 14 };

  it('adds "on account" to new days from a caller without expected values', () => {
    expect(
      withImpliedPaymentMode({ payment_terms_days: 30 }, stored),
    ).toMatchObject({ payment_mode: 'ON_ACCOUNT' });
  });

  it('leaves the mode alone for an editor that sent expected values (AUT-4447)', () => {
    const write = {
      payment_terms_days: 30,
      expected_values: { payment_terms_days: 14 },
    };
    expect(withImpliedPaymentMode(write, stored)).toBe(write);
  });
});

describe('parts discount (AUT-3381)', () => {
  const stored = { parts_discount_percent: '15' };

  it('refuses a change without the payment-terms permission', () => {
    for (const parts_discount_percent of [10, null]) {
      expect(() =>
        assertCanChangeCustomerPaymentTerms(
          { parts_discount_percent },
          stored,
          'SALES',
        ),
      ).toThrow(ForbiddenException);
    }
  });

  it('lets an unchanged value pass and drops it from the write', () => {
    expect(() =>
      assertCanChangeCustomerPaymentTerms(
        { parts_discount_percent: 15 },
        stored,
        'SALES',
      ),
    ).not.toThrow();
    expect(
      withoutUnpermittedPaymentTerms({ parts_discount_percent: 15 }, 'SALES'),
    ).toEqual({});
  });

  it('lets an administrator change it', () => {
    expect(() =>
      assertCanChangeCustomerPaymentTerms(
        { parts_discount_percent: 20 },
        stored,
        'ADMIN',
      ),
    ).not.toThrow();
  });
});
