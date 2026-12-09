import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type WorkshopBoardSearchBarProps = {
  query: string
  partsWaiting: boolean
  overdue: boolean
  /** Number of matching cards; `null` while no filter is active. */
  matchCount: number | null
  onQueryChange: (value: string) => void
  onPartsWaitingChange: (on: boolean) => void
  onOverdueChange: (on: boolean) => void
  onClear: () => void
}

export function WorkshopBoardSearchBar({
  query,
  partsWaiting,
  overdue,
  matchCount,
  onQueryChange,
  onPartsWaitingChange,
  onOverdueChange,
  onClear,
}: WorkshopBoardSearchBarProps) {
  const { t } = useTranslation('workshop')
  return (
    <div role="search" className="space-y-2" data-testid="board-search">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={t('board.search.placeholder')}
            aria-label={t('board.search.label')}
            className="pl-9 max-sm:min-h-11"
            maxLength={100}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={partsWaiting ? 'default' : 'outline'}
            aria-pressed={partsWaiting}
            className="max-sm:min-h-11"
            onClick={() => onPartsWaitingChange(!partsWaiting)}
          >
            {t('board.search.partsWaiting')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={overdue ? 'default' : 'outline'}
            aria-pressed={overdue}
            className="max-sm:min-h-11"
            onClick={() => onOverdueChange(!overdue)}
          >
            {t('board.search.overdue')}
          </Button>
          {matchCount !== null ? (
            <Button type="button" size="sm" variant="ghost" className="max-sm:min-h-11" onClick={onClear}>
              {t('board.search.clear')}
            </Button>
          ) : null}
        </div>
      </div>
      <p role="status" data-testid="board-search-result" className="min-h-4 text-xs text-muted-foreground">
        {matchCount === null
          ? null
          : matchCount === 0
            ? t('board.search.noMatches')
            : t('board.search.matches', { count: matchCount })}
      </p>
    </div>
  )
}
