import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Inbox, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  HISTORY_PERIODS,
  HISTORY_STATUSES,
  hasActiveHistoryFilters,
  type useApprovalHistoryFilters,
  type HistoryPeriod,
  type HistoryStatus,
} from './use-approval-history-filters'

const SEARCH_DEBOUNCE_MS = 300

type History = ReturnType<typeof useApprovalHistoryFilters>

const ALL = 'all'

/** Single-choice chip row; the "all" chip clears the filter. */
function ChipGroup<T extends string>({
  label,
  value,
  allLabel,
  options,
  onChange,
  testIdPrefix,
  children,
}: {
  label: string
  value: T | null
  allLabel: string
  options: ReadonlyArray<{ value: T; label: string }>
  onChange: (value: T | null) => void
  testIdPrefix: string
  children?: ReactNode
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      aria-label={label}
      value={value ?? ALL}
      onValueChange={(next) => {
        // Radix reports '' when the active chip is pressed again: keep the selection.
        if (next === '') return
        onChange(next === ALL ? null : (next as T))
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <ToggleGroupItem value={ALL} className="max-sm:min-h-11 pointer-coarse:min-h-11" data-testid={`${testIdPrefix}-all`}>
        {allLabel}
      </ToggleGroupItem>
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          className="max-sm:min-h-11 pointer-coarse:min-h-11"
          data-testid={`${testIdPrefix}-${option.value}`}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
      {children}
    </ToggleGroup>
  )
}

/** Search box plus status and period chips for the all-status proposal list. */
export function ApprovalsHistoryFilters({ history }: { history: History }) {
  const { state, setQuery: onQueryChange, setStatus: onStatusChange, setPeriod: onPeriodChange } = history
  const { t } = useTranslation('agent')
  const [draft, setDraft] = useState(state.q)
  const statusLabels: Record<HistoryStatus, string> = {
    PENDING: t('approvals.history.statusPending'),
    APPROVED: t('approvals.history.statusApproved'),
    REJECTED: t('approvals.history.statusRejected'),
    EXPIRED: t('approvals.history.statusExpired'),
    FAILED: t('approvals.history.statusFailed'),
  }
  const periodLabels: Record<HistoryPeriod, string> = {
    today: t('approvals.history.periodToday'),
    '7d': t('approvals.history.period7d'),
    '30d': t('approvals.history.period30d'),
  }

  // Follow URL changes (reset, back/forward).
  useEffect(() => setDraft(state.q), [state.q])

  useEffect(() => {
    // Whitespace-only input maps to "no search": nothing to write.
    if (draft === state.q || (!draft.trim() && !state.q)) return
    const timer = window.setTimeout(() => onQueryChange(draft), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [draft, state.q, onQueryChange])

  if (!state.showAll) return null

  return (
    <div className="space-y-3" data-testid="approvals-history-filters">
      <div className="relative max-w-md">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t('approvals.history.searchPlaceholder')}
          aria-label={t('approvals.history.searchLabel')}
          maxLength={100}
          className="pl-9"
          data-testid="approvals-search-input"
        />
      </div>
      <ChipGroup
        label={t('approvals.history.statusGroup')}
        value={state.status}
        allLabel={t('approvals.history.statusAll')}
        options={HISTORY_STATUSES.map((status) => ({ value: status, label: statusLabels[status] }))}
        onChange={onStatusChange}
        testIdPrefix="history-status"
      />
      <div className="flex flex-wrap items-center gap-2">
        <ChipGroup
          label={t('approvals.history.periodGroup')}
          value={state.period}
          allLabel={t('approvals.history.periodAll')}
          options={HISTORY_PERIODS.map((period) => ({ value: period, label: periodLabels[period] }))}
          onChange={onPeriodChange}
          testIdPrefix="history-period"
        />
        {hasActiveHistoryFilters(state) && (
          <Button asChild size="sm" variant="ghost">
            <Link to={{ search: '?view=all' }} replace data-testid="history-reset-btn">
              {t('approvals.history.reset')}
            </Link>
          </Button>
        )}
      </div>
    </div>
  )
}

/** Empty inbox/history card; the copy differs when a search or filter hides everything. */
export function ApprovalsEmptyState({ filtered }: { filtered: boolean }) {
  const { t } = useTranslation('agent')
  return (
    <div
      className="rounded-lg border border-dashed border-border bg-muted/50 p-12 text-center"
      data-testid="approvals-empty-state"
    >
      <Inbox className="mx-auto mb-3 h-10 w-10 text-muted-foreground" aria-hidden="true" />
      <h3 className="text-base font-semibold text-foreground">
        {filtered ? t('approvals.history.noResults') : t('approvals.emptyState')}
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">
        {filtered ? t('approvals.history.noResultsDesc') : t('approvals.emptyStateDesc')}
      </p>
    </div>
  )
}
