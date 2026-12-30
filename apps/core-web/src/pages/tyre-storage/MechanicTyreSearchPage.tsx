import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useTyreSetSearch, type TyreSetSearchHit } from '@/api/tyre-storage-search'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatTyreSetStatusLabel } from '@/lib/i18n/enum-labels'
import { ensureNamespaceLoaded } from '@/lib/i18n'

const SEARCH_DEBOUNCE_MS = 300

function SearchHit({ hit }: { hit: TyreSetSearchHit }) {
  const { t } = useTranslation('inventory')
  const place = [hit.locationCode, hit.binLabel].filter(Boolean).join(' · ')
  return (
    <li>
      <Link
        to={APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', hit.id)}
        className="flex min-h-16 items-center justify-between gap-3 rounded-lg border bg-card p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0">
          <span className="block truncate font-semibold">{hit.vehiclePlate ?? t('tyreStorage.floorSearch.noPlate')}</span>
          <span className="block truncate text-sm text-muted-foreground">
            {[hit.number, place].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className="flex flex-col items-end gap-1">
          <StatusBadge status={hit.status} label={formatTyreSetStatusLabel(hit.status)} />
          {hit.preparedSince ? <StatusBadge status="RECOMMENDED" label={t('tyreStorage.prepare.prepared')} /> : null}
        </span>
      </Link>
    </li>
  )
}

function SearchResults({ term }: { term: string }) {
  const { t } = useTranslation(['inventory', 'common'])
  const { data, isError, refetch } = useTyreSetSearch(term)
  const note = (key: 'hint' | 'loading' | 'empty' | 'more') => (
    <p role="status" className="text-sm text-muted-foreground">{t(`inventory:tyreStorage.floorSearch.${key}`)}</p>
  )
  if (!term) return note('hint')
  if (isError) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">{t('inventory:tyreStorage.floorSearch.failed')}</p>
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => void refetch()}>
          {t('common:actions.retry')}
        </Button>
      </div>
    )
  }
  if (!data) return note('loading')
  if (data.data.length === 0) return note('empty')
  return (
    <div className="space-y-2">
      <ul className="space-y-2" aria-label={t('inventory:tyreStorage.floorSearch.results')}>
        {data.data.map((hit) => <SearchHit key={hit.id} hit={hit} />)}
      </ul>
      {data.hasMore && note('more')}
    </div>
  )
}

/** Tyre storage of the mechanic shell: find a set by plate, bin or TS number, then book it on its page (AUT-4182). */
export default function MechanicTyreSearchPage() {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const [input, setInput] = useState('')
  const term = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS)

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-3 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t('tyreStorage.floorSearch.title')}</h1>
      <div className="space-y-1">
        <Label htmlFor="tyre-floor-search">{t('tyreStorage.floorSearch.label')}</Label>
        <Input id="tyre-floor-search" type="search" enterKeyHint="search" autoComplete="off" maxLength={60}
          className="min-h-11 text-base" value={input} onChange={(event) => setInput(event.target.value)} />
      </div>
      <SearchResults term={term} />
    </div>
  )
}
