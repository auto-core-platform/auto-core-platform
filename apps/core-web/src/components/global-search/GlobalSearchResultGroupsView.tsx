import { PackagePlus, SlidersHorizontal, Truck, X } from 'lucide-react'
import * as React from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useAuthSession } from '@/api/auth-session'
import type { SearchGroup, SearchResult, SearchResultType } from '@/api/search'
import type { MeSite } from '@/api/sites'
import { can, isMechanicProfile, type Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Badge } from '@/components/ui/badge'
import { CommandEmpty, CommandGroup, CommandItem, CommandSeparator } from '@/components/ui/command'
import { Spinner } from '@/components/ui/spinner'
import { INTERACTION_LOADING_TIMINGS } from '@/features/interaction/loading-timings'
import { useDelayedFlag } from '@/hooks/useDelayedFlag'
import { canMoveStock } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { buildActionDialogHref } from '@/features/actions/use-action-dialog-param'
import { canManageInventoryItems } from '@/features/inventory/inventory-management-permissions'
import { formatCurrency, formatNumber } from '@/lib/format'
import { i18n } from '@/lib/i18n'
import { primaryLocationLabel } from '@/lib/primary-location-label'
import { formatStatusLabel, formatTyreSetStatusLabel, translateEnum } from '@/lib/i18n/enum-labels'
import type { RecentSearchItem } from './global-search-recent'
import {
  getSearchPrefixes,
  SEARCH_TYPE_REGISTRY,
  SEARCH_TYPE_PERMISSIONS,
  searchTypesForRole,
} from './global-search-types'

const TYRE_SET_STATUSES = new Set(['NEW', 'IN_STORAGE', 'ON_VEHICLE', 'RETURNED', 'DISPOSED'])

const MONEY_PART = /^(-?\d+\.\d{2}) ([A-Z]{3})$/

/** "SKU · 14 Stk. · Regal A, Fach 01": available quantity and bin of the active site, when the API sent them. */
/** A result row: search hits carry the part stock, recent items do not. */
type ResultItem = RecentSearchItem & Partial<Pick<SearchResult, 'availableQuantity' | 'binLocation' | 'binLocationMore' | 'onOrderQuantity' | 'discontinued'>>

function formatPartSubtitle(item: ResultItem): string | null {
  const parts = [item.subtitle]
  if (item.discontinued) parts.push(i18n.t('common:partStatus.discontinued'))
  if (item.availableQuantity !== undefined) {
    parts.push(i18n.t('nav:globalSearch.part.quantity', { quantity: formatNumber(item.availableQuantity) }))
    parts.push(item.binLocation ? primaryLocationLabel(item.binLocation, item.binLocationMore) : i18n.t('nav:globalSearch.part.noBin'))
    if (item.onOrderQuantity) {
      parts.push(i18n.t('nav:globalSearch.part.onOrder', { quantity: formatNumber(item.onOrderQuantity) }))
    }
  }
  return parts.filter(Boolean).join(' · ') || null
}

function formatResultSubtitle(item: ResultItem): string | null {
  if (item.type === 'part') return formatPartSubtitle(item)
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
  if (item.type === 'vehicle_notice') {
    // `TYPE · Title`: only the leading wire type is localized.
    const [type, ...rest] = item.subtitle.split(' · ')
    return [translateEnum('vehicleNoticeType', type), ...rest].join(' · ')
  }
  if (item.type === 'stock_transfer' || item.type === 'inventory_count') {
    // `STATUS · From → To` / `STATUS · Site`: only the leading wire status is localized.
    const [status, ...rest] = item.subtitle.split(' · ')
    return [formatStatusLabel(status), ...rest].join(' · ')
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
  item: ResultItem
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

type PartStockAction = { id: string; label: string; icon: typeof PackagePlus; href: string }

/** Receive, move and adjust for one part: each opens its dialog on the ledger page; hidden without the permission. */
function usePartStockActions(part: SearchResult): PartStockAction[] {
  const access = useAccess()
  const { t } = useTranslation('nav')
  const ledger = part.href.split('?')[0]
  const sku = new URLSearchParams(part.href.split('?')[1] ?? '').get('sku')
  const href = (actionId: string) => buildActionDialogHref(ledger, actionId, sku ? `sku=${encodeURIComponent(sku)}` : '')
  const manage = canManageInventoryItems(access)
  return [
    { id: ENTITY_ACTION_IDS.inventoryItemReceive, label: t('globalSearch.part.receive'), icon: PackagePlus, allowed: manage },
    { id: ENTITY_ACTION_IDS.inventoryItemMove, label: t('globalSearch.part.move'), icon: Truck, allowed: canMoveStock(access) },
    { id: ENTITY_ACTION_IDS.inventoryItemAdjust, label: t('globalSearch.part.adjust'), icon: SlidersHorizontal, allowed: manage },
  ]
    .filter((action) => action.allowed)
    .map(({ id, label, icon }) => ({ id, label, icon, href: href(id) }))
}

/** Direct stock actions under the best part hit, reachable with the arrow keys. */
function PartStockActionItems({ part, onNavigate }: { part: SearchResult; onNavigate: (href: string) => void }) {
  const actions = usePartStockActions(part)
  return (
    <>
      {actions.map(({ id, label, icon: Icon, href }) => (
        <CommandItem
          key={id}
          value={`part-action:${part.id}:${id}`}
          className="min-h-11 pl-9"
          onSelect={() => onNavigate(href)}
        >
          <Icon aria-hidden="true" className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-sm">{label}</span>
        </CommandItem>
      ))}
    </>
  )
}

export function SearchResultGroup({
  group,
  activeSiteId,
  siteNames,
  onSelect,
  onNavigate,
}: {
  group: SearchGroup
  activeSiteId: string | null
  siteNames: ReadonlyMap<string, string>
  onSelect: (result: SearchResult) => void
  onNavigate: (href: string) => void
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
      {group.results.map((result, index) => (
        <React.Fragment key={`${result.type}:${result.id}`}>
          <ResultRow
            item={result}
            value={`${result.type}:${result.id}`}
            badge={siteBadge(result)}
            onSelect={() => onSelect(result)}
          />
          {result.type === 'part' && index === 0 ? <PartStockActionItems part={result} onNavigate={onNavigate} /> : null}
        </React.Fragment>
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

/**
 * Search types the server returns to a member without a system role. Lives here and not in the types module: that one
 * is part of the startup bundle, which must not pull in the access module.
 */
function searchTypesForPermissions(access: Access): SearchResultType[] {
  return Object.entries(SEARCH_TYPE_PERMISSIONS).flatMap(([type, permission]) =>
    can(access, permission) ? [type as SearchResultType] : [],
  )
}

export function PrefixHelp() {
  const role = useAuthSession().data?.activeRole
  const access = useAccess()
  const types = role ? searchTypesForRole(role) : searchTypesForPermissions(access)

  return (
    <div className="px-3 py-2 text-xs text-muted-foreground" data-testid="palette-prefix-help">
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {getSearchPrefixes(types).map(({ prefix, type }) => (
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
  // Deactivated records stay behind the active ones, whatever their score (AUT-3716).
  similar.sort((a, b) => Number(a.inactive ?? false) - Number(b.inactive ?? false) || b.score - a.score)
  return {
    exactGroups: groups.map((group) => ({ ...group, results: group.results.filter((result) => !result.fuzzy) })),
    similar,
  }
}

/** "No match" text; a mechanic is pointed at their own tasks, since that is all the search offers them. */
function SearchEmptyState({ query }: { query: string }) {
  const { t } = useTranslation('nav')
  const mechanic = isMechanicProfile(useAccess())

  return (
    <CommandEmpty>
      <p>{t(mechanic ? 'globalSearch.emptyMechanic' : 'globalSearch.emptyNoMatch', { query })}</p>
    </CommandEmpty>
  )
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
  onNavigate,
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
  onNavigate: (href: string) => void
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
        <SearchEmptyState query={query} />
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
          onNavigate={onNavigate}
        />
      ))}
      <DidYouMeanGroup results={similar} onSelect={onSelect} />
      {hasGroups || showSpinner || error ? <CommandSeparator /> : null}
    </>
  )
}
