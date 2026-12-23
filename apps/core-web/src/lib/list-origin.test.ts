import { describe, expect, it } from 'vitest'
import { listOriginState, nextListId, readListOrigin } from './list-origin'

const origin = { path: '/finance/payables', search: '?filter_due=skonto', ids: ['a', 'b'] }

describe('list origin (AUT-2769)', () => {
  it('WHEN the state holds the expected list THEN it is read back', () => {
    expect(readListOrigin(listOriginState(origin), '/finance/payables')).toEqual(origin)
  })

  it('WHEN the state is missing, malformed or from another list THEN there is no origin', () => {
    for (const state of [null, undefined, {}, { listOrigin: null }, { listOrigin: { path: '/finance/payables' } }]) {
      expect(readListOrigin(state, '/finance/payables')).toBeUndefined()
    }
    expect(readListOrigin(listOriginState(origin), '/other')).toBeUndefined()
  })

  it('WHEN asked for the next record THEN the list order decides and the end has none', () => {
    expect(nextListId(origin, 'a')).toBe('b')
    expect(nextListId(origin, 'b')).toBeUndefined()
    expect(nextListId(origin, 'x')).toBeUndefined()
  })
})
