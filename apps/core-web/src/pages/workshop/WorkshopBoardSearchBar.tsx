import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { buttonVariants } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { InfoHint } from '@/components/ui/info-hint'

const filterItemClassName =
  'px-3 text-sm max-sm:min-h-11 data-[state=on]:bg-foreground data-[state=on]:text-background'

type WorkshopBoardSearchBarProps = {
  query: string
  partsWaiting: boolean
  overdue: boolean
  /** Number of matching cards; `null` while no filter is active. */
  matchCount: number | null
  /** How many of the matches are in "ready for pickup". */
  readyCount: number
  /** Ways out shown under the result line when nothing matches. */
  noMatchHelp: React.ReactNode
  onQueryChange: (value: string) => void
  onPartsWaitingChange: (on: boolean) => void
  onOverdueChange: (on: boolean) => void
  onClear: () => void
}

/** "1 Treffer · abholbereit": the count, plus how many of them are ready for pickup. */
function SearchResultText({ matchCount, readyCount }: { matchCount: number; readyCount: number }) {
  const { t } = useTranslation('workshop')
  if (matchCount === 0) return t('board.search.noMatches')
  const count = t('board.search.matches', { count: matchCount })
  if (readyCount === 0) return count
  const ready =
    readyCount === matchCount ? t('board.search.ready') : t('board.search.readySome', { count: readyCount })
  return `${count} · ${ready}`
}

export function WorkshopBoardSearchBar({
  query,
  partsWaiting,
  overdue,
  matchCount,
  readyCount,
  noMatchHelp,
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
          <ToggleGroup
            type="multiple"
            value={[...(partsWaiting ? ['parts'] : []), ...(overdue ? ['overdue'] : [])]}
            onValueChange={(values) => {
              // One URL write per change: two in the same tick would drop the first.
              if (values.includes('parts') !== partsWaiting) onPartsWaitingChange(!partsWaiting)
              else onOverdueChange(!overdue)
            }}
            className="flex flex-wrap gap-2"
          >
            <ToggleGroupItem value="parts" variant="outline" className={filterItemClassName}>
              {t('board.search.partsWaiting')}
            </ToggleGroupItem>
            <ToggleGroupItem value="overdue" variant="outline" className={filterItemClassName}>
              {t('board.search.overdue')}
            </ToggleGroupItem>
          </ToggleGroup>
          <InfoHint label={t('orderCard.parts.legendLabel')} data-testid="board-border-legend">
            {t('orderCard.parts.legend')}
          </InfoHint>
          {matchCount !== null ? (
            <button
              type="button"
              className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'max-sm:min-h-11')}
              onClick={onClear}
            >
              {t('board.search.clear')}
            </button>
          ) : null}
        </div>
      </div>
      <p role="status" data-testid="board-search-result" className="min-h-4 text-xs text-muted-foreground">
        {matchCount === null ? null : <SearchResultText matchCount={matchCount} readyCount={readyCount} />}
      </p>
      {matchCount === 0 ? noMatchHelp : null}
    </div>
  )
}
