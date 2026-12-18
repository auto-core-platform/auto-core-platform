import { throwApiResponseError } from './api-error'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { isUiLanguage } from '@/lib/i18n/constants'
import { i18n } from '@/lib/i18n/init-i18n'

export type SearchGroup = components['schemas']['SearchGroupDto']
export type SearchResult = components['schemas']['SearchResultDto']
export type SearchResultType = SearchResult['type']

export const searchKeys = {
  all: ['search'] as const,
  results: (scope: string | null, q: string, types: readonly SearchResultType[] | undefined) =>
    [...searchKeys.all, scope, q, types ?? []] as const,
}

/** Yield displayable groups without waiting for the rest of the response. */
export async function* fetchSearchGroups(
  q: string,
  types?: readonly SearchResultType[],
  signal?: AbortSignal,
): AsyncGenerator<SearchGroup> {
  const searchApiOrigin = import.meta.env.VITE_SEARCH_API_BASE_URL?.replace(/\/$/, '') ?? ''
  const query: Pick<components['schemas']['SearchQueryDto'], 'q' | 'types' | 'lang'> = {
    q,
    types: types?.join(','),
    lang: isUiLanguage(i18n.language) ? i18n.language : 'de',
  }
  const response = await fetchWithAuth(`${searchApiOrigin}/api/search/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(query),
    signal,
  })
  if (!response.ok) await throwApiResponseError(response, 'Search failed')
  if (!response.body) throw new Error('Search response body missing')

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  try {
    let remaining = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break

      const lines = (remaining + value).split('\n')
      remaining = lines.pop() ?? ''
      for (const line of lines) {
        const group = JSON.parse(line) as SearchGroup
        if (group.results.length || group.error) yield group
      }
    }
    if (remaining) throw new Error('Incomplete search response')
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
