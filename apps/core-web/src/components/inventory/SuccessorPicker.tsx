import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { useInventory } from '@/api/inventory'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import type { SuccessorRef } from './item-numbers'
import { preventEnterSubmit } from './prevent-enter-submit'

const MIN_SEARCH_LENGTH = 2

function SearchResults({ search, excludeItemId, onPick }: { search: string; excludeItemId?: string; onPick: (item: SuccessorRef) => void }) {
  const { t } = useTranslation('inventory')
  const { data, isError, isFetching } = useInventory({ search, pageSize: 8 })
  const items = (data?.data ?? []).filter((item) => item.id !== excludeItemId)

  if (isError) return <p role="alert" className="text-sm text-destructive">{t('itemNumbers.searchFailed')}</p>
  if (!items.length) {
    return <p className="text-sm text-muted-foreground">{t(isFetching ? 'itemNumbers.searching' : 'itemNumbers.noResults')}</p>
  }
  return (
    <ul className="grid max-h-48 min-w-0 gap-1 overflow-y-auto">
      {items.map((item) => (
        <li key={item.id} className="min-w-0">
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-11 w-full min-w-0 justify-start whitespace-normal break-all text-left"
            data-action-exempt="ui-state"
            onClick={() => onPick({ id: item.id, sku: item.sku })}
          >
            {item.sku} · {item.name}
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** "Ersetzt durch": picks the successor article by search; the article itself is not offered. */
export function SuccessorPicker({
  id,
  value,
  onChange,
  excludeItemId,
}: {
  id: string
  value: SuccessorRef | null
  onChange: (next: SuccessorRef | null) => void
  excludeItemId?: string
}) {
  const { t } = useTranslation('inventory')
  const [search, setSearch] = React.useState('')
  const term = useDebouncedValue(search.trim(), 250)

  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{t('itemNumbers.successor')}</Label>
      {value ? (
        <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border pl-3">
          <span className="min-w-0 break-all text-sm font-medium">{value.sku}</span>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 min-w-11"
            aria-label={t('itemNumbers.removeSuccessor')}
            data-action-exempt="ui-state"
            onClick={() => onChange(null)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        <>
          <Input
            id={id}
            value={search}
            autoComplete="off"
            placeholder={t('itemNumbers.successorSearch')}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={preventEnterSubmit}
          />
          {term.length >= MIN_SEARCH_LENGTH ? (
            <SearchResults
              search={term}
              excludeItemId={excludeItemId}
              onPick={(item) => {
                setSearch('')
                onChange(item)
              }}
            />
          ) : null}
        </>
      )}
    </div>
  )
}
