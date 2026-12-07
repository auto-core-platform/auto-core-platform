import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Inbox, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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

function Chip({
  active,
  onClick,
  testId,
  children,
}: {
  active: boolean
  onClick: () => void
  testId: string
  children: string
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={active ? 'default' : 'outline'}
      aria-pressed={active}
      onClick={onClick}
      data-testid={testId}
    >
      {children}
    </Button>
  )
}

/** Search box plus status and period chips for the all-status proposal list. */
export function ApprovalsHistoryFilters({ history }: { history: History }) {
  const { state, setQuery: onQueryChange, setStatus: onStatusChange, setPeriod: onPeriodChange, reset: onReset } = history
  const { t } = useTranslation('agent')
  const [draft, setDraft] = useState(state.q)
  const statusLabels: Record<HistoryStatus, string> = {
    PENDING: t('approvals.history.statusPending'),
    APPROVED: t('approvals.history.statusApproved'),
    REJECTED: t('approvals.history.statusRejected'),
    EXPIRED: t('approvals.history.statusExpired'),
  }
  const periodLabels: Record<HistoryPeriod, string> = {
    today: t('approvals.history.periodToday'),
    '7d': t('approvals.history.period7d'),
    '30d': t('approvals.history.period30d'),
  }

  // Follow URL changes (reset, back/forward).
  useEffect(() => setDraft(state.q), [state.q])

  useEffect(() => {
    if (draft === state.q) return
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
      <div
        role="group"
        aria-label={t('approvals.history.statusGroup')}
        className="flex flex-wrap items-center gap-2"
      >
        <Chip
          active={state.status === null}
          onClick={() => onStatusChange(null)}
          testId="history-status-all"
        >
          {t('approvals.history.statusAll')}
        </Chip>
        {HISTORY_STATUSES.map((status) => (
          <Chip
            key={status}
            active={state.status === status}
            onClick={() => onStatusChange(status)}
            testId={`history-status-${status}`}
          >
            {statusLabels[status]}
          </Chip>
        ))}
      </div>
      <div
        role="group"
        aria-label={t('approvals.history.periodGroup')}
        className="flex flex-wrap items-center gap-2"
      >
        <Chip
          active={state.period === null}
          onClick={() => onPeriodChange(null)}
          testId="history-period-all"
        >
          {t('approvals.history.periodAll')}
        </Chip>
        {HISTORY_PERIODS.map((period) => (
          <Chip
            key={period}
            active={state.period === period}
            onClick={() => onPeriodChange(period)}
            testId={`history-period-${period}`}
          >
            {periodLabels[period]}
          </Chip>
        ))}
        {hasActiveHistoryFilters(state) && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onReset}
            data-testid="history-reset-btn"
          >
            {t('approvals.history.reset')}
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
