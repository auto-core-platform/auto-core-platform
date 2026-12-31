import { describe, expect, it } from 'vitest'
import { matchesPartsDemandSearch } from './shortage-filter'

const fields = ['WO-2026-0003', 'Müller & Söhne', 'W-7741UA', 'BP-1', 'Bremsbeläge vorne']

describe('matchesPartsDemandSearch (AUT-4406)', () => {
  it.each([
    ['an empty search', ''],
    ['only spaces', '   '],
    ['a plate without separators', 'W7741UA'],
    ['a plate with other separators', 'W 7741 UA'],
    ['another case with umlauts', 'MÜLLER'],
    ['words from different fields', 'söhne bremsbeläge 0003'],
    ['a separator that is in the field', '&'],
  ])('matches %s', (_case, query) => {
    expect(matchesPartsDemandSearch(fields, query)).toBe(true)
  })

  it.each([
    ['a word that is nowhere', 'müller ölfilter'],
    ['separators that are in no field', '+++'],
    ['a word spread over two fields', '0003müller'],
    ['another ending of a word', 'bremsen'],
  ])('does not match %s', (_case, query) => {
    expect(matchesPartsDemandSearch(fields, query)).toBe(false)
  })

  it('skips missing values', () => {
    expect(matchesPartsDemandSearch([null, undefined, 'BP-1'], 'bp1')).toBe(true)
    expect(matchesPartsDemandSearch([null, undefined], 'null')).toBe(false)
  })
})
