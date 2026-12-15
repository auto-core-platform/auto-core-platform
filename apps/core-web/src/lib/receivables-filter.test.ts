import { describe, expect, it } from 'vitest'
import { parseReceivablesFilter, receivablesFilterQuery, withReceivablesFilter } from './receivables-filter'

describe('creditOnly receivables filter (AUT-2660)', () => {
  it('round-trips through the URL and the API query', () => {
    const filter = parseReceivablesFilter(new URLSearchParams('creditOnly=true'))
    expect(filter.creditOnly).toBe(true)
    expect(withReceivablesFilter(new URLSearchParams('tab=customers'), filter).toString()).toBe('tab=customers&creditOnly=true')
    expect(receivablesFilterQuery(filter).toString()).toBe('creditOnly=true')
  })

  it('drops a hand-edited value', () => {
    expect(parseReceivablesFilter(new URLSearchParams('creditOnly=yes')).creditOnly).toBeUndefined()
  })
})
