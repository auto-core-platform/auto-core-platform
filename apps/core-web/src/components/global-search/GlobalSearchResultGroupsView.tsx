import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { SearchGroup, SearchResult } from '@/api/search'
import type { MeSite } from '@/api/sites'
import { Badge } from '@/components/ui/badge'
import { CommandEmpty, CommandGroup, CommandItem, CommandSeparator } from '@/components/ui/command'
import { Spinner } from '@/components/ui/spinner'
import { INTERACTION_LOADING_TIMINGS } from '@/features/interaction/loading-timings'
import { useDelayedFlag } from '@/hooks/useDelayedFlag'
import { formatCurrency } from '@/lib/format'
import { i18n } from '@/lib/i18n'
import { formatTyreSetStatusLabel } from '@/lib/i18n/enum-labels'
import type { RecentSearchItem } from './global-search-recent'
import { getSearchPrefixes, SEARCH_TYPE_REGISTRY } from './global-search-types'

const TYRE_SET_STATUSES = new Set(['NEW', 'IN_STORAGE', 'ON_VEHICLE', 'RETURNED', 'DISPOSED'])

const MONEY_PART = /^(-?\d+\.\d{2}) ([A-Z]{3})$/

function formatResultSubtitle(item: RecentSearchItem): string | null {
  if (!item.subtitle) return null
  if (item.type === 'legacy_open_item') {
    // The API sends the remaining amount as `120.50 EUR`; show it in the user's number format.
    return item.subtitle
      .split(' · ')
      .map((part) => {
        const money = MONEY_PART.exec(part)
        return money ? formatCurrency(money[1], money[2]) : part
      })
      .join(' · ')
  }
  if (item.type !== 'tyre_set') return item.subtitle
  return item.subtitle
    .split(' · ')
    .map((part) => (TYRE_SET_STATUSES.has(part) ? formatTyreSetStatusLabel(part) : part))
    .join(' · ')
}

function ResultRow({
  item,
  value,
  badge,
  onSelect,
  children,
}: {
  item: RecentSearchItem
  value: string
  badge?: string | null
  onSelect: (item: RecentSearchItem) => void
  children?: ReactNode
}) {
  useTranslation('enums')
  const Icon = SEARCH_TYPE_REGISTRY[item.type].icon
  const subtitle = formatResultSubtitle(item)

  return (
    <CommandItem value={value} onSelect={() => onSelect(item)}>
      <Icon aria-hidden="true" className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{item.title}</span>
        {subtitle ? <span className="truncate text-xs text-muted-foreground">{subtitle}</span> : null}
      </div>
      {badge ? (
        <Badge variant="outline" className="ml-2 shrink-0 font-normal">
          {badge}
        </Badge>
      ) : null}
      {children}
    </CommandItem>
  )
}

export function SearchResultGroup({
  group,
  activeSiteId,
  siteNames,
  onSelect,
}: {
  group: SearchGroup
  activeSiteId: string | null
  siteNames: ReadonlyMap<string, string>
  onSelect: (result: SearchResult) => void
}) {
  const { t } = useTranslation('nav')
  if (group.results.length === 0 && !group.error) return null

  const siteBadge = (result: SearchResult) =>
    result.siteId && result.siteId !== activeSiteId
      ? (siteNames.get(result.siteId) ?? t('globalSearch.otherSite'))
      : null

  return (
    <CommandGroup heading={i18n.t(SEARCH_TYPE_REGISTRY[group.type].labelKey)}>
      {group.error ? (
        <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
          {t('globalSearch.groupUnavailable')}
        </p>
      ) : null}
      {group.results.map((result) => (
        <ResultRow
          key={`${result.type}:${result.id}`}
          item={result}
          value={`${result.type}:${result.id}`}
          badge={siteBadge(result)}
          onSelect={() => onSelect(result)}
        />
      ))}
    </CommandGroup>
  )
}

/** Similarity hits of every type (probable typos), shown after the exact groups. */
export function DidYouMeanGroup({
  results,
  onSelect,
}: {
  results: SearchResult[]
  onSelect: (result: SearchResult) => void
}) {
  const { t } = useTranslation('nav')
  if (results.length === 0) return null

  return (
    <CommandGroup heading={t('globalSearch.didYouMean')} data-testid="global-search-did-you-mean">
      {results.map((result) => (
        <ResultRow
          key={`${result.type}:${result.id}`}
          item={result}
          value={`fuzzy:${result.type}:${result.id}`}
          badge={i18n.t(SEARCH_TYPE_REGISTRY[result.type].labelKey)}
          onSelect={() => onSelect(result)}
        />
      ))}
    </CommandGroup>
  )
}

export function RecentItemsGroup({
  items,
  onSelect,
  onRemove,
}: {
  items: RecentSearchItem[]
  onSelect: (item: RecentSearchItem) => void
  onRemove: (item: RecentSearchItem) => void
}) {
  const { t } = useTranslation('nav')
  if (items.length === 0) return null

  return (
    <CommandGroup heading={t('globalSearch.recent')}>
      {items.map((item) => (
        <ResultRow key={`${item.type}:${item.id}`} item={item} value={`recent:${item.type}:${item.id}`} onSelect={onSelect}>
          <button
            type="button"
            aria-label={t('globalSearch.removeRecent', { title: item.title })}
            className="ml-2 shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            // cmdk selects the highlighted item on Enter, even when the key comes from this button.
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.stopPropagation()
            }}
            onClick={(event) => {
              event.stopPropagation()
              onRemove(item)
            }}
          >
            <X aria-hidden="true" className="h-3 w-3" />
          </button>
        </ResultRow>
      ))}
    </CommandGroup>
  )
}

export function PrefixHelp() {
  const { t } = useTranslation('nav')

  return (
    <div className="px-3 py-2 text-xs text-muted-foreground">
      <p className="font-medium">{t('globalSearch.prefixHelp')}</p>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {getSearchPrefixes().map(({ prefix, type }) => (
          <li key={prefix}>
            <code className="rounded bg-muted px-1">{prefix}:</code> {i18n.t(SEARCH_TYPE_REGISTRY[type].labelKey)}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Similarity hits move out of their type group into one "Did you mean" list, best match first. */
function splitSimilarResults(groups: SearchGroup[]): { exactGroups: SearchGroup[]; similar: SearchResult[] } {
  const similar = groups.flatMap((group) => group.results.filter((result) => result.fuzzy))
  similar.sort((a, b) => b.score - a.score)
  return {
    exactGroups: groups.map((group) => ({ ...group, results: group.results.filter((result) => !result.fuzzy) })),
    similar,
  }
}

/** Everything under the input once the user has typed: loading, a failed request, per-type groups or "no match". */
export function SearchResults({
  groups,
  isLoading,
  isSearching,
  error,
  hasSections,
  activeSiteId,
  sites,
  query,
  onSelect,
}: {
  groups: SearchGroup[]
  isLoading: boolean
  isSearching: boolean
  error: Error | null
  hasSections: boolean
  activeSiteId: string | null
  sites: MeSite[]
  query: string
  onSelect: (result: SearchResult) => void
}) {
  const { t } = useTranslation('nav')
  const showSpinner = useDelayedFlag(isLoading, INTERACTION_LOADING_TIMINGS.refreshIndicatorDelayMs)
  const siteNames = new Map(sites.map((site) => [site.id, site.name]))
  const groupsByType = new Map<string, SearchGroup>(groups.map((group) => [group.type, group]))
  const { exactGroups: orderedGroups, similar } = splitSimilarResults(
    Object.keys(SEARCH_TYPE_REGISTRY)
      .map((type) => groupsByType.get(type))
      .filter((group) => group !== undefined),
  )
  const hasGroups = similar.length > 0 || orderedGroups.some((group) => group.results.length > 0 || group.error)
  const isEmpty = !hasGroups && !hasSections && !isSearching && !error

  return (
    <>
      {isEmpty ? (
        <CommandEmpty>
          <p>{t('globalSearch.emptyNoMatch', { query })}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('globalSearch.emptyHint')}</p>
        </CommandEmpty>
      ) : null}
      {error ? <div className="px-2 py-6 text-sm text-destructive">{t('globalSearch.unavailable')}</div> : null}
      {showSpinner ? <Spinner className="mx-3 my-2 text-muted-foreground" /> : null}
      {orderedGroups.map((group) => (
        <SearchResultGroup
          key={group.type}
          group={group}
          activeSiteId={activeSiteId}
          siteNames={siteNames}
          onSelect={onSelect}
        />
      ))}
      <DidYouMeanGroup results={similar} onSelect={onSelect} />
      {hasGroups || showSpinner || error ? <CommandSeparator /> : null}
    </>
  )
}
