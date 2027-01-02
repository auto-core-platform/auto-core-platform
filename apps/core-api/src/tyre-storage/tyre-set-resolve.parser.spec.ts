import { describe, expect, it } from 'vitest';
import { parseTyreSetResolveInput } from './tyre-set-resolve.parser.js';

const ID = '3f2b8c1e-4d5a-4e6f-8a7b-9c0d1e2f3a4b';

describe('parseTyreSetResolveInput', () => {
  it('reads a label URL from any origin', () => {
    expect(
      parseTyreSetResolveInput(`https://qa.example.test/t/${ID}?a=1#b`),
    ).toEqual({ kind: 'id', id: ID });
    expect(
      parseTyreSetResolveInput(
        `http://localhost:5173/tyre-sets/${ID.toUpperCase()}`,
      ),
    ).toEqual({ kind: 'id', id: ID });
  });

  it('reads a UUID and an 8-character code case-insensitively', () => {
    expect(parseTyreSetResolveInput(` ${ID} `)).toEqual({ kind: 'id', id: ID });
    expect(parseTyreSetResolveInput('3F2B8C1E')).toEqual({
      kind: 'code',
      prefix: '3f2b8c1e',
    });
  });

  it('reads the set number with or without TS- and leading zeros', () => {
    for (const input of ['TS-000036', 'ts-36', 'TS36', 'ts 36', ' 36 ']) {
      expect(parseTyreSetResolveInput(input)).toEqual({
        kind: 'number',
        number: 'TS-000036',
      });
    }
    expect(parseTyreSetResolveInput('TS-1000000')).toEqual({
      kind: 'number',
      number: 'TS-1000000',
    });
  });

  it('keeps eight digits as a code', () => {
    expect(parseTyreSetResolveInput('03812345')).toEqual({
      kind: 'code',
      prefix: '03812345',
    });
  });

  it('rejects anything else', () => {
    for (const input of [
      '',
      'abc',
      '3f2b8c1',
      '1234567',
      'TS-',
      '3f2b8c1eZ',
      'https://x.test/a/b',
      `x${ID}`,
    ]) {
      expect(parseTyreSetResolveInput(input)).toBeNull();
    }
  });
});
