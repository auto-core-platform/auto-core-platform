import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { LegalEntityCountry } from '@prisma/client';
import {
  allowedInvoiceTaxRates,
  assertInvoiceItemsValid,
  resolveInvoiceTaxCountry,
} from './invoice-item-validation.helpers.js';

const AT = allowedInvoiceTaxRates(LegalEntityCountry.AT);
const DE = allowedInvoiceTaxRates(LegalEntityCountry.DE);

function codeOf(fn: () => void): Record<string, unknown> {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as Record<
      string,
      unknown
    >;
  }
  throw new Error('expected rejection');
}

describe('assertInvoiceItemsValid tax rate (AUT-1607)', () => {
  const line = { description: 'Pads', quantity: 1 };

  it.each([0, 10, 13, 20, '20.00'])('accepts rate %s', (taxRate) => {
    expect(() =>
      assertInvoiceItemsValid([{ ...line, taxRate }], AT),
    ).not.toThrow();
  });

  it.each([33, 7, 19, -1, 100])('rejects rate %s', (taxRate) => {
    const body = codeOf(() =>
      assertInvoiceItemsValid([{ ...line, taxRate }], AT),
    );
    expect(body).toMatchObject({
      code: 'INVOICE_ITEM_TAX_RATE_NOT_ALLOWED',
      line: 1,
    });
  });

  it('names the 1-based position of the offending line', () => {
    const body = codeOf(() =>
      assertInvoiceItemsValid(
        [
          { ...line, taxRate: 20 },
          { ...line, taxRate: 20 },
          { ...line, taxRate: 33 },
        ],
        AT,
      ),
    );
    expect(body).toMatchObject({ line: 3 });
  });

  it('accepts 19 and 7 for a DE legal entity', () => {
    expect(() =>
      assertInvoiceItemsValid(
        [
          { ...line, taxRate: 19 },
          { ...line, taxRate: 7 },
          { ...line, taxRate: 0 },
        ],
        DE,
      ),
    ).not.toThrow();
  });

  it('rejects 13 for a DE legal entity and lists the allowed rates', () => {
    const body = codeOf(() =>
      assertInvoiceItemsValid([{ ...line, taxRate: 13 }], DE),
    );
    expect(body).toMatchObject({
      code: 'INVOICE_ITEM_TAX_RATE_NOT_ALLOWED',
      line: 1,
      rates: '19, 7, 0',
    });
  });

  it('rejects 19 for an AT legal entity', () => {
    expect(() =>
      assertInvoiceItemsValid([{ ...line, taxRate: 19 }], AT),
    ).toThrow(BadRequestException);
  });

  it('resolves the country from the legal entity, else the site, else null', async () => {
    const prisma = {
      legalEntity: {
        findFirst: vi.fn().mockResolvedValue({ country_iso: 'DE' }),
      },
      site: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
      },
    } as never;
    await expect(
      resolveInvoiceTaxCountry(prisma, 't', { legal_entity_id: 'le' }),
    ).resolves.toBe('DE');
    await expect(
      resolveInvoiceTaxCountry(prisma, 't', { site_id: 's' }),
    ).resolves.toBe('AT');
    await expect(resolveInvoiceTaxCountry(prisma, 't', {})).resolves.toBeNull();
  });
});
