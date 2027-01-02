import { describe, expect, it, vi } from 'vitest';
import { PurchaseInvoiceController } from './purchase-invoice.controller.js';

describe('PurchaseInvoiceController duplicateCheck (AUT-3253)', () => {
  const checkDuplicate = vi.fn();
  const controller = new PurchaseInvoiceController(
    { checkDuplicate } as never,
    {} as never,
    {} as never,
  );

  it('passes single query values on', () => {
    void controller.duplicateCheck('v-1', 'RE 1', 'inv-1', '2026-03-02', '120');

    expect(checkDuplicate).toHaveBeenLastCalledWith(
      'v-1',
      'RE 1',
      'inv-1',
      '2026-03-02',
      '120',
    );
  });

  it('treats a repeated parameter (an array) as not sent', () => {
    const repeated = ['a', 'b'] as unknown as string;

    void controller.duplicateCheck(
      repeated,
      repeated,
      repeated,
      repeated,
      repeated,
    );

    expect(checkDuplicate).toHaveBeenLastCalledWith(
      '',
      '',
      undefined,
      undefined,
      undefined,
    );
  });
});
