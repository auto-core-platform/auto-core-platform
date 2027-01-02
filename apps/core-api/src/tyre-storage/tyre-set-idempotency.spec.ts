import { describe, expect, it } from 'vitest';
import {
  hashTyreSetCreateRequest,
  normalizeIdempotencyKey,
} from './tyre-set-idempotency.js';

describe('tyre set idempotency', () => {
  it('hashes equal payloads equally regardless of key order', () => {
    expect(
      hashTyreSetCreateRequest({ a: 1, b: [{ c: 2, d: 3 }] }, 'u', 's'),
    ).toBe(
      hashTyreSetCreateRequest(
        { b: [{ d: 3, c: 2 }], a: 1, x: undefined },
        'u',
        's',
      ),
    );
  });

  it('separates users, sites and payloads', () => {
    const base = hashTyreSetCreateRequest({ a: 1 }, 'u', 's');
    expect(hashTyreSetCreateRequest({ a: 2 }, 'u', 's')).not.toBe(base);
    expect(hashTyreSetCreateRequest({ a: 1 }, 'v', 's')).not.toBe(base);
    expect(hashTyreSetCreateRequest({ a: 1 }, 'u', 't')).not.toBe(base);
  });

  it('trims keys and rejects empty or oversized ones', () => {
    expect(normalizeIdempotencyKey(undefined)).toBeNull();
    expect(normalizeIdempotencyKey(' k ')).toBe('k');
    expect(() => normalizeIdempotencyKey('  ')).toThrow();
    expect(() => normalizeIdempotencyKey('x'.repeat(129))).toThrow();
  });
});
