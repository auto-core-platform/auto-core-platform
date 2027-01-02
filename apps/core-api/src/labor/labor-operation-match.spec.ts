import { describe, expect, it } from 'vitest';
import {
  inIdOrder,
  matchLaborOperations,
  pinExactCode,
  rankByRelevance,
} from './labor-operation-match.js';

const rows = [
  {
    id: 'other',
    code: 'AB-100',
    description: 'Bremsflüssigkeit wechseln, siehe BR-900',
  },
  {
    id: 'br900',
    code: 'BR-900',
    description: 'Bremsbeläge vorne erneuern',
    category: { name: 'Bremsanlage' },
  },
  { id: 'rear', code: 'BR-910', description: 'Bremsscheiben hinten erneuern' },
];

const ids = (query: string) =>
  rankByRelevance(matchLaborOperations(rows, query)).map((match) => match.id);

describe('matchLaborOperations (AUT-3452)', () => {
  it.each([
    'BR-900',
    'bremsbeläge vorne',
    'vorne bremsbeläge',
    'Bremsbelaege',
    'br900',
    'br 900',
    'Bremsbelag',
  ])('"%s" finds BR-900', (query) => {
    expect(ids(query)).toContain('br900');
  });

  it('puts the exact code first', () => {
    expect(ids('br900')).toEqual(['br900', 'other']);
  });

  it.each([
    ['AE-10', ['A-10', 'AE-10']],
    ['ae-10', ['A-10', 'AE-10']],
    ['AE10', ['A-10', 'AE-10']],
    ['10-1', ['1-01', '10-1']],
    ['1-01', ['10-1', '1-01']],
  ])(
    'puts the typed code "%s" above codes that only look alike',
    (query, codes) => {
      // The wrong row comes first in the input.
      const matches = matchLaborOperations(
        codes.map((code) => ({ id: code, code, description: 'Arbeit' })),
        query,
      );
      const typed = codes[1];

      expect(rankByRelevance(matches)[0].id).toBe(typed);
      expect(pinExactCode(matches)[0].id).toBe(typed);
    },
  );

  it('forgives a one-letter typo when nothing matches as typed', () => {
    expect(ids('bremsscheibem')).toEqual(['rear']);
  });

  it.each([
    ['vrone', 'first letters swapped'],
    ['vonre', 'middle letters swapped'],
    ['vorme', 'letter replaced'],
    ['orne', 'letter missing'],
  ])('still finds "%s" (%s)', (query) => {
    expect(ids(query)).toEqual(['br900']);
  });

  it('forgives a swap of the middle letters of a four-letter word', () => {
    const matches = matchLaborOperations(
      [{ id: 'belt', code: 'A-1', description: 'Gurt prüfen' }],
      'grut',
    );

    expect(matches.map((match) => match.id)).toEqual(['belt']);
  });

  it('requires every word', () => {
    expect(ids('bremsbeläge hinten')).toEqual([]);
  });

  it('returns nothing for unrelated input, also wildcard characters', () => {
    expect(ids('getriebe')).toEqual([]);
    expect(ids('%')).toEqual([]);
  });

  it('searches the category only when the row carries it', () => {
    expect(ids('bremsanlage')).toEqual(['br900']);
  });

  it('keeps the given order apart from the exact code', () => {
    const matches = matchLaborOperations(rows, 'br-900');
    expect(pinExactCode(matches).map((match) => match.id)).toEqual([
      'br900',
      'other',
    ]);
  });

  it('restores the order of the ids and drops missing rows', () => {
    expect(inIdOrder(['b', 'x', 'a'], [{ id: 'a' }, { id: 'b' }])).toEqual([
      { id: 'b' },
      { id: 'a' },
    ]);
  });
});
