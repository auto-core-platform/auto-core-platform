import { createContext, useContext } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'

import { fetchSearchGroups, searchKeys, type SearchResult, type SearchResultType } from '@/api/search'
import { isSearchableQuery } from '@/components/global-search/global-search-types'

/** Search setup of the list; set by `DataTable`. `type` enables "Meinten Sie …" (AUT-1249), `searchColumn` tells the empty state which term the user searched. */
export type DataTableSuggestionConfig = { type?: SearchResultType; searchColumn?: string; applyAsSearch?: boolean }
export const DataTableSuggestionContext = createContext<DataTableSuggestionConfig | undefined>(undefined)

export const MAX_LIST_SUGGESTIONS = 5
/** `/api/search/stream` rejects a longer `q`, so a long paste is cut before it is sent (AUT-4024). */
const MAX_SUGGESTION_TERM_LENGTH = 100

async function fetchListSuggestions(type: SearchResultType, term: string, signal: AbortSignal): Promise<SearchResult[]> {
  const hits: SearchResult[] = []
  for await (const group of fetchSearchGroups(term, [type], signal)) hits.push(...group.results)
  return hits.slice(0, MAX_LIST_SUGGESTIONS)
}

function useListSuggestions(type: SearchResultType | undefined, term: string) {
  const trimmed = term.trim().slice(0, MAX_SUGGESTION_TERM_LENGTH)
  return useQuery({
    queryKey: [...searchKeys.all, 'list-suggestions', type, trimmed],
    queryFn: ({ signal }) => fetchListSuggestions(type as SearchResultType, trimmed, signal),
    enabled: type !== undefined && isSearchableQuery(trimmed),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
}

const SUGGESTION_CLASS = 'inline-flex min-h-11 items-center rounded-md px-2 font-medium text-primary underline-offset-4 hover:underline'

type DataTableSuggestionsProps = {
  term: string
  /** Applies the label as search term for results that have no record page of their own. */
  onApplySearch: (term: string) => void
}

/** "Meinten Sie: A, B" for an empty search result; renders nothing without hits or on error. */
export function DataTableSuggestions({ term, onApplySearch }: DataTableSuggestionsProps) {
  const { t } = useTranslation('common')
  const { pathname } = useLocation()
  const config = useContext(DataTableSuggestionContext)
  const type = config?.type
  const { data } = useListSuggestions(type, term)
  // A suggestion that searches the list for the term just searched would change nothing.
  const searched = term.trim().toLowerCase()
  // Applied as search, two records with one title (two "Volvo V60") are one suggestion.
  // A deactivated record is not "what you meant"; the list offers it on its own (AUT-3716).
  const hits = data?.filter((hit) => !hit.inactive).filter((hit, index, active) => !config?.applyAsSearch
    || (hit.title.trim().toLowerCase() !== searched && active.findIndex((other) => other.title === hit.title) === index))
  if (!hits?.length) return null
  return (
    <nav aria-label={t('dataTable.didYouMeanLabel')} data-testid="list-suggestions" className="flex flex-wrap items-center justify-center gap-x-1 text-sm">
      <span className="text-muted-foreground">{t('dataTable.didYouMean')}</span>
      {hits.map((hit) =>
        config?.applyAsSearch || hit.href.split('?')[0] === pathname ? (
          <button key={hit.id} type="button" className={SUGGESTION_CLASS} onClick={() => onApplySearch(hit.title)}>
            {hit.title}
          </button>
        ) : (
          <Link key={hit.id} to={hit.href} className={SUGGESTION_CLASS}>
            {hit.title}
          </Link>
        ),
      )}
    </nav>
  )
}
