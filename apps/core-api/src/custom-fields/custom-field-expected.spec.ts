import { describe, expect, it } from 'vitest';
import { conflictingCustomFieldKeys } from './custom-field-expected.js';

describe('conflictingCustomFieldKeys (AUT-4283)', () => {
  it('names a written key that changed since it was seen', () => {
    expect(
      conflictingCustomFieldKeys(
        { a: 'theirs' },
        { a: 'mine' },
        { a: 'mine' },
        { a: 'seen' },
      ),
    ).toEqual(['a']);
  });

  it('accepts a value that already holds what is written, and keys that are not written', () => {
    expect(
      conflictingCustomFieldKeys(
        { a: 'mine', b: 'theirs' },
        { a: 'mine', b: 'theirs' },
        { a: 'mine' },
        { a: 'seen', b: 'seen' },
      ),
    ).toEqual([]);
  });

  it('treats a missing, null and empty value alike, but not zero or false', () => {
    const merged = { a: 'x', b: 'x', c: 'x', d: 'x' };
    expect(
      conflictingCustomFieldKeys({ c: 0, d: false }, merged, merged, {
        a: null,
        b: '',
        c: null,
        d: '',
      }),
    ).toEqual(['c', 'd']);
  });

  it('checks nothing without expected values', () => {
    expect(
      conflictingCustomFieldKeys({ a: 1 }, { a: 2 }, { a: 2 }, undefined),
    ).toEqual([]);
  });
});
