import { describe, expect, it } from 'vitest';
import {
  catalogCodeWhere,
  describeCodeMatch,
  normalizeCatalogCode,
} from './catalog-code-match.js';

describe('catalog code match (AUT-1448)', () => {
  it('normalises OEM numbers regardless of separators and case', () => {
    expect(normalizeCatalogCode('04e-115 561.t')).toBe('04E115561T');
  });

  it('matches by exact EAN and by normalised OEM number', () => {
    expect(catalogCodeWhere(' 04E-115 561 ')).toEqual([
      { ean: '04E-115 561' },
      { oem_normalized: { has: '04E115561' } },
    ]);
    expect(catalogCodeWhere('4009026100071')).toEqual([
      { ean: '4009026100071' },
      { oem_normalized: { has: '4009026100071' } },
    ]);
  });

  it.each([undefined, '', '  ', 'abc', '-.-.'])(
    'adds no code match for %o',
    (search) => {
      expect(catalogCodeWhere(search)).toEqual([]);
    },
  );

  it('tells an EAN hit from an OEM hit and a name hit', () => {
    const item = { ean: '4009026100071', oem_normalized: ['04E115561'] };
    expect(describeCodeMatch(item, '4009026100071')).toBe('ean');
    expect(describeCodeMatch(item, '04e-115 561')).toBe('oem');
    expect(describeCodeMatch(item, 'oil filter')).toBeNull();
  });
});
