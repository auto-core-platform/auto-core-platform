import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { fetchLegacyOpenItemsCsv } from './useLegacyOpenItems'

vi.mock('./client', () => ({ fetchWithAuth: vi.fn() }))

const fetchMock = vi.mocked(fetchWithAuth)

describe('fetchLegacyOpenItemsCsv', () => {
  afterAll(async () => {
    await i18n.changeLanguage('de')
  })

  beforeEach(() => {
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(new Response('csv'))
  })

  it.each([
    ['de', 'de'],
    ['de-AT', 'de'],
    ['en', 'en'],
    ['en-GB', 'en'],
  ])('requests the export in the UI language %s as %s', async (language, expected) => {
    await i18n.changeLanguage(language)
    await fetchLegacyOpenItemsCsv({ overdue: false, customerId: undefined })
    const init = fetchMock.mock.calls[0][1]
    expect(init?.headers).toEqual({ Accept: 'text/csv', 'Accept-Language': expected })
  })
})
