import { afterEach, describe, expect, it } from 'vitest';
import { TyreReceiptLegalConfig } from './tyre-receipt.legal-config.js';

describe('TyreReceiptLegalConfig', () => {
  const key = 'TYRE_STORAGE_RECEIPT_LEGAL_VERSION';
  const previous = process.env[key];

  afterEach(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });

  it.each([
    [undefined, null],
    ['', null],
    ['tyre-storage-receipt-v0.9', null],
    ['tyre-storage-receipt-v1.0', 'tyre-storage-receipt-v1.0'],
  ])('maps %o to %o (fails closed)', (value, expected) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    expect(new TyreReceiptLegalConfig().configuredVersion()).toBe(expected);
  });
});
