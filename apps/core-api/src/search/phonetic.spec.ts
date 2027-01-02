import { describe, expect, it } from 'vitest';
import {
  colognePhonetic,
  foldSearchText,
  phoneticCodes,
  phoneticSearchCodes,
} from './phonetic.js';

describe('colognePhonetic', () => {
  it.each([
    ['Meier', '67'],
    ['Schmitt', '862'],
    ['Fischer', '387'],
    ['Vischer', '387'],
    ['MüllerLüdenscheidt', '65752682'],
    ['Breschnew', '17863'],
  ])('%s → %s', (word, code) => {
    expect(colognePhonetic(word)).toBe(code);
  });

  it('finds Mayer, Maier and Meyer for Meier and Schmidt for Schmitt', () => {
    for (const other of ['Mayer', 'Maier', 'Meyer']) {
      expect(colognePhonetic(other)).toBe(colognePhonetic('Meier'));
    }
    expect(colognePhonetic('Schmidt')).toBe(colognePhonetic('Schmitt'));
  });

  it('keeps a leading vowel code', () => {
    expect(colognePhonetic('Anna')).toBe('06');
  });

  it('returns an empty code for input without letters', () => {
    expect(colognePhonetic('123')).toBe('');
  });
});

describe('foldSearchText', () => {
  it('folds ß, umlauts and accents to one form on both sides', () => {
    const folded = foldSearchText('Grossmann');
    expect(foldSearchText('Groessmann')).toBe(folded);
    expect(foldSearchText('Größmann')).toBe(folded);
    expect(foldSearchText('Öztürk')).toBe(foldSearchText('Ozturk'));
    expect(foldSearchText('Oeztuerk')).toBe(foldSearchText('Öztürk'));
    expect(foldSearchText('Müller')).toBe(foldSearchText('Mueller'));
    expect(foldSearchText('José')).toBe('jose');
    // Letters PostgreSQL unaccent maps but NFD does not decompose.
    expect(foldSearchText('Đorđević')).toBe('dordevic');
    expect(foldSearchText('Łukasz')).toBe('lukasz');
    expect(foldSearchText('Michał')).toBe('michal');
  });
});

describe('phoneticCodes', () => {
  it('collects distinct codes of every word of the name fields', () => {
    expect(phoneticCodes(['Hans', 'Mayer', null, 'Meyer GmbH'])).toEqual(
      expect.arrayContaining(['67', '461']),
    );
    expect(
      phoneticCodes(['Mayer', 'Meyer']).filter((c) => c === '67'),
    ).toHaveLength(1);
  });

  it('ignores too short words in search input', () => {
    expect(phoneticSearchCodes(['Meier', 'Li'])).toEqual(['67']);
  });
});
