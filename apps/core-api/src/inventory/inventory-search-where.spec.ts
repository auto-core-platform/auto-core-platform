import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertInventorySearchLength,
  foldedNameWhere,
  inventoryTermWhere,
} from './inventory-search-where.js';

describe('inventoryTermWhere', () => {
  it.each([
    ['%', '\\%'],
    ['_', '\\_'],
    ['a\\b', 'a\\\\b'],
  ])('matches %s literally on name, SKU and brand', (term, escaped) => {
    const json = JSON.stringify(inventoryTermWhere(term));
    const literal = JSON.stringify({ contains: escaped, mode: 'insensitive' });
    expect(json).toContain(`"name":${literal}`);
    expect(json).toContain(`"sku":${literal}`);
    expect(json).toContain(`"brand":{"name":${literal}}`);
  });

  it.each(['öl', 'Öl', 'o\u0308l', 'Ölfilter', 'maß'])(
    'skips the separator-free SKU match for %s',
    (term) => {
      expect(JSON.stringify(inventoryTermWhere(term))).not.toContain(
        'sku_search',
      );
    },
  );

  it('adds the separator-free SKU match only for alphanumeric content', () => {
    expect(JSON.stringify(inventoryTermWhere('%'))).not.toContain('sku_search');
    expect(JSON.stringify(inventoryTermWhere('of-10'))).toContain(
      '"sku_search":{"contains":"of10"',
    );
  });

  it('treats a word with an umlaut as a word, without the separator-free SKU match (AUT-3129)', () => {
    const json = JSON.stringify(inventoryTermWhere('öl'));
    expect(json).not.toContain('sku_search');
    expect(json).toContain('"name":{"contains":"öl","mode":"insensitive"}');
    expect(json).toContain('"sku":{"contains":"öl","mode":"insensitive"}');
  });
});

describe('foldedNameWhere (AUT-3131)', () => {
  it.each(['groesser', 'grosser', 'größer', 'GRÖẞER'])(
    'folds %s to the same stored spelling',
    (term) => {
      expect(foldedNameWhere(term)).toEqual({
        search_key: { contains: 'grosser' },
      });
    },
  );

  it('matches a two-letter key only at a word start', () => {
    const where = foldedNameWhere('oel');
    expect(where?.OR).toContainEqual({ search_key: { startsWith: 'ol' } });
    expect(where?.OR).toContainEqual({ search_key: { contains: ' ol' } });
    expect(where?.OR).not.toContainEqual({ search_key: { contains: 'ol' } });
  });

  it('keeps wildcards literal and skips a single folded letter', () => {
    expect(foldedNameWhere('50%')).toEqual({
      search_key: { contains: '50\\%' },
    });
    expect(foldedNameWhere('ae')).toBeNull();
  });

  it('adds the folded name to a search word only on request', () => {
    expect(JSON.stringify(inventoryTermWhere('groesser'))).not.toContain(
      'search_key',
    );
    expect(JSON.stringify(inventoryTermWhere('groesser', true))).toContain(
      '"search_key":{"contains":"grosser"}',
    );
  });
});

describe('assertInventorySearchLength', () => {
  it('accepts 100 characters and rejects 101 with a 400', () => {
    expect(() => assertInventorySearchLength('a'.repeat(100))).not.toThrow();
    expect(() => assertInventorySearchLength(undefined)).not.toThrow();
    expect(() => assertInventorySearchLength(['a', 'b'])).toThrow(
      BadRequestException,
    );
    expect(() => assertInventorySearchLength('a'.repeat(101))).toThrow(
      BadRequestException,
    );
  });
});
