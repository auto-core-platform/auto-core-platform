import { TIER_SCORE } from './search-ranking.js';
import {
  appendFuzzyMatches,
  candidateAnchors,
  fuzzySimilarity,
  fuzzyThreshold,
  withinOneEdit,
  wordSimilarity,
} from './fuzzy-match.js';

describe('fuzzy-match', () => {
  it('scores typos above the threshold and unrelated words below', () => {
    for (const typo of ['musterman', 'mustremann', 'mustermnn']) {
      expect(wordSimilarity(typo, 'Mustermann')).toBeGreaterThanOrEqual(0.4);
    }
    expect(
      wordSimilarity('bremsbelg', 'Bremsbelag vorne'),
    ).toBeGreaterThanOrEqual(0.4);
    expect(wordSimilarity('musterman', 'Zimmermann')).toBeLessThan(0.4);
    expect(wordSimilarity('Müller', 'muller')).toBe(1);
  });

  it('requires every term to be similar', () => {
    expect(
      fuzzySimilarity(['max', 'musterman'], ['Max', 'Mustermann']),
    ).toBeGreaterThan(0.4);
    expect(
      fuzzySimilarity(['anna', 'musterman'], ['Max', 'Mustermann']),
    ).toBeLessThan(0.4);
    expect(fuzzySimilarity(['x'], [null, undefined])).toBe(0);
  });

  it('qualifies the correct word for every single-typo query through some fragment group', () => {
    const row = 'mustermann';
    for (const typo of ['musterman', 'mustremann', 'mustermnn', 'mstermann']) {
      expect(
        candidateAnchors(typo).some((group) =>
          group.every((fragment) => row.includes(fragment)),
        ),
      ).toBe(true);
    }
    expect(candidateAnchors('abc')).toEqual([]);
  });

  it('does not qualify a word that only shares one common fragment', () => {
    for (const other of ['hartmann', 'hofmann', 'hermann']) {
      expect(
        candidateAnchors('mustremann').some((group) =>
          group.every((fragment) => other.includes(fragment)),
        ),
      ).toBe(false);
    }
  });

  it('accepts one edit on plates and rejects two', () => {
    expect(withinOneEdit('W12345A', 'W12845A')).toBe(true);
    expect(withinOneEdit('W12345A', 'W1235A')).toBe(true);
    expect(withinOneEdit('W12345A', 'W123456A')).toBe(true);
    expect(withinOneEdit('W12345A', 'W12435A')).toBe(true);
    expect(withinOneEdit('W12345A', 'W12899A')).toBe(false);
  });

  it('reads the threshold from the environment with a safe fallback', () => {
    expect(fuzzyThreshold(undefined)).toBe(0.4);
    expect(fuzzyThreshold('0.6')).toBe(0.6);
    expect(fuzzyThreshold('abc')).toBe(0.4);
    expect(fuzzyThreshold('2')).toBe(0.4);
  });

  it('ranks exact hits before similarity hits and never duplicates them', async () => {
    const result = await appendFuzzyMatches({
      limit: 5,
      exact: [{ row: { id: 'a' }, score: TIER_SCORE.contains }],
      anchors: [['mus']],
      fetchCandidates: () =>
        Promise.resolve([{ id: 'a' }, { id: 'b' }, { id: 'c' }]),
      similarity: (row) => (row.id === 'b' ? 0.9 : 0.5),
    });
    expect(result.map(({ row }) => row.id)).toEqual(['a', 'b', 'c']);
    expect(result[0].fuzzy).toBeUndefined();
    for (const hit of result.slice(1)) {
      expect(hit.fuzzy).toBe(true);
      expect(hit.score).toBeLessThan(TIER_SCORE.contains);
    }
    expect(result[1].score).toBeGreaterThan(result[2].score);
  });

  it('drops candidates under the threshold and skips the query without anchors', async () => {
    const fetchCandidates = jest.fn().mockResolvedValue([{ id: 'x' }]);
    const none = await appendFuzzyMatches({
      limit: 5,
      exact: [],
      anchors: [['mus']],
      fetchCandidates,
      similarity: () => 0.2,
    });
    expect(none).toEqual([]);
    fetchCandidates.mockClear();
    await appendFuzzyMatches({
      limit: 5,
      exact: [],
      anchors: [],
      fetchCandidates,
      similarity: () => 1,
    });
    expect(fetchCandidates).not.toHaveBeenCalled();
  });
});
