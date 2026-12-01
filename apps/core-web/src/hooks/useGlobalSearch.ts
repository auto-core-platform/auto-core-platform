import { useEffect, useMemo, useState } from 'react'
import { experimental_streamedQuery, useQuery } from '@tanstack/react-query'
import { fetchSearchGroups, searchKeys, type SearchGroup } from '@/api/search'
import { isSearchableQuery, parseSearchInput } from '@/components/global-search/global-search-types'

const SEARCH_DEBOUNCE_MS = 300

function useRetainedSearchGroups(scope: string | null, groups: SearchGroup[] | undefined) {
  const [previous, setPrevious] = useState({ scope, groups })
  // Cancelling a superseded stream can roll back its query cache, so remember what was visible.
  const retained = scope === previous.scope ? groups ?? previous.groups : groups
  if (scope !== previous.scope || retained !== previous.groups) {
    setPrevious({ scope, groups: retained })
  }
  return retained
}

export function useGlobalSearch(input: string, scope: string | null) {
  const trimmed = input.trim()
  const parsed = useMemo(() => parseSearchInput(trimmed), [trimmed])
  const [debounced, setDebounced] = useState<typeof parsed>()

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(parsed), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [parsed])

  const { q, types } = parsed
  const wantsSearch = scope !== null && isSearchableQuery(q)
  const isDebouncing = parsed !== debounced
  const enabled = wantsSearch && !isDebouncing
  const query = useQuery({
    queryKey: searchKeys.results(scope, q, types),
    queryFn: experimental_streamedQuery({
      streamFn: ({ signal }) => fetchSearchGroups(q, types, signal),
      refetchMode: 'replace',
    }),
    enabled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })

  const currentGroups = wantsSearch ? query.data : undefined
  const replacement = query.isFetching && !currentGroups?.some((group) => group.results.length)
    ? undefined
    : currentGroups
  const retained = useRetainedSearchGroups(wantsSearch ? scope : null, replacement)

  return {
    groups: retained ?? currentGroups ?? [],
    isSearching: wantsSearch && (isDebouncing || query.isFetching),
    isLoading: enabled && query.isFetching && !replacement,
    error: enabled ? query.error : null,
  }
}
