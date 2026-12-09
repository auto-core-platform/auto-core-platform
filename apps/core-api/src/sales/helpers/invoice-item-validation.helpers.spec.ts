import { BadRequestException } from '@nestjs/common';
import { assertInvoiceItemsValid } from './invoice-item-validation.helpers.js';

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
    expect(() => assertInvoiceItemsValid([{ ...line, taxRate }])).not.toThrow();
  });

  it.each([33, 7, 19, -1, 100])('rejects rate %s', (taxRate) => {
    const body = codeOf(() => assertInvoiceItemsValid([{ ...line, taxRate }]));
    expect(body).toMatchObject({
      code: 'INVOICE_ITEM_TAX_RATE_NOT_ALLOWED',
      line: 1,
    });
  });

  it('names the 1-based position of the offending line', () => {
    const body = codeOf(() =>
      assertInvoiceItemsValid([
        { ...line, taxRate: 20 },
        { ...line, taxRate: 20 },
        { ...line, taxRate: 33 },
      ]),
    );
    expect(body).toMatchObject({ line: 3 });
  });
});
