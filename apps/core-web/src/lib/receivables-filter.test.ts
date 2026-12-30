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

describe('site and company receivables filter (AUT-4213)', () => {
  const siteId = '33333333-3333-4333-8333-333333333333'
  const legalEntityId = '44444444-4444-4444-8444-444444444444'

  it('round-trips through the URL and the API query', () => {
    const filter = parseReceivablesFilter(new URLSearchParams({ siteId, legalEntityId }))
    expect(filter).toMatchObject({ siteId, legalEntityId })
    expect(withReceivablesFilter(new URLSearchParams(), filter).toString()).toBe(`siteId=${siteId}&legalEntityId=${legalEntityId}`)
    expect(receivablesFilterQuery(filter).toString()).toBe(`siteId=${siteId}&legalEntityId=${legalEntityId}`)
  })

  it('drops a value that is no id', () => {
    const filter = parseReceivablesFilter(new URLSearchParams('siteId=graz&legalEntityId=1'))
    expect(receivablesFilterQuery(filter).toString()).toBe('')
  })
})
