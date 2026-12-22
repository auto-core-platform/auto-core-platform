import { useEffect, useState } from 'react'
import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { Inbox } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AgentDateRangeFields, AgentErrorState, AgentLoadingState, AgentRefreshButton } from '@/components/agent/agent-tab-parts'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useDecisionShadowLogs } from '@/api/decision-shadow-logs'
import { formatDateTime } from '@/lib/format'
import type {
  DecisionShadowLog,
  DecisionShadowUseCase,
} from '@/api/decision-shadow-logs'
import { toLocalEndOfDayIso, toLocalStartOfDayIso } from './ActivityTab'

const USE_CASE_OPTIONS: DecisionShadowUseCase[] = [
  'import_row_matching',
  'document_sort',
]

/** Read-only shadow log view. It has filters and paging only; nothing here applies a suggestion. */
export function DecisionShadowTab() {
  const [useCaseFilter, setUseCaseFilter] = useState<
    'ALL' | DecisionShadowUseCase
  >('ALL')
  const [startDate, setStartDate] = useState<string>('')
  const [endDate, setEndDate] = useState<string>('')

  const { t } = useTranslation('agent')

  useEffect(() => { void ensureNamespaceLoaded('agent') }, [])


  const {
    data: logsData,
    isLoading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useDecisionShadowLogs({
    useCase: useCaseFilter === 'ALL' ? undefined : useCaseFilter,
    startDate: startDate ? toLocalStartOfDayIso(startDate) : undefined,
    endDate: endDate ? toLocalEndOfDayIso(endDate) : undefined,
    limit: 50,
  })

  const rows = logsData?.pages.flatMap((page) => page.data) ?? []

  return (
    <div className="space-y-6" data-testid="decision-shadow-tab">
      {/* Filter toolbar: filters apply on change, so there is no Apply button */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-card p-4 shadow-sm">
        <div className="grid w-full grid-cols-1 gap-3 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-1.5">
            <div className="flex items-center gap-1">
              <label
                htmlFor="decision-shadow-use-case-select"
                className="text-xs text-muted-foreground font-medium"
              >
                {t('decisionShadow.filters.useCaseLabel')}:
              </label>
              <InfoHint label={t('decisionShadow.infoAria')}>
                  {t('decisionShadow.description')}
                </InfoHint>
            </div>
            <select data-list-filter
              id="decision-shadow-use-case-select"
              value={useCaseFilter}
              onChange={(e) =>
                setUseCaseFilter(e.target.value as 'ALL' | DecisionShadowUseCase)
              }
              className="h-9 w-full rounded-md border border-border bg-card px-2.5 py-1 text-base text-foreground shadow-sm focus:border-ring focus:outline-none sm:w-auto md:text-xs"
              data-testid="filter-decision-shadow-use-case-select"
            >
              <option value="ALL">
                {t('decisionShadow.filters.allUseCases')}
              </option>
              {USE_CASE_OPTIONS.map((useCase) => (
                <option key={useCase} value={useCase}>
                  {t(`decisionShadow.useCases.${useCase}`)}
                </option>
              ))}
            </select>
          </div>

          <AgentDateRangeFields
            idPrefix="decision-shadow"
            startDate={startDate}
            endDate={endDate}
            onStartChange={setStartDate}
            onEndChange={setEndDate}
            startTestId="filter-decision-shadow-start-date-input"
            endTestId="filter-decision-shadow-end-date-input"
          />
        </div>

        <AgentRefreshButton onRefresh={() => refetch()} />
      </div>

      {isLoading && <AgentLoadingState />}

      {isError && <AgentErrorState onRetry={() => refetch()} />}

      {!isLoading && !isError && rows.length === 0 && (
        <div
          className="rounded-lg border border-dashed border-border bg-muted/50 p-12 text-center"
          data-testid="decision-shadow-empty-state"
        >
          <Inbox
            className="mx-auto mb-3 h-10 w-10 text-muted-foreground"
            aria-hidden="true"
          />
          <h3 className="text-base font-semibold text-foreground">
            {t('decisionShadow.emptyState')}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('decisionShadow.emptyStateDesc')}
          </p>
        </div>
      )}

      {!isLoading && !isError && rows.length > 0 && (
        <div className="rounded-lg border border-border bg-card shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <Table data-testid="decision-shadow-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t('decisionShadow.columns.time')}</TableHead>
                  <TableHead>{t('decisionShadow.columns.useCase')}</TableHead>
                  <TableHead>{t('decisionShadow.columns.suggestion')}</TableHead>
                  <TableHead>
                    {t('decisionShadow.columns.actualOutcome')}
                  </TableHead>
                  <TableHead>{t('decisionShadow.columns.match')}</TableHead>
                  <TableHead>{t('decisionShadow.columns.latency')}</TableHead>
                  <TableHead>{t('decisionShadow.columns.provider')}</TableHead>
                  <TableHead>{t('decisionShadow.columns.error')}</TableHead>
                  <TableHead>{t('decisionShadow.columns.traceId')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <DecisionShadowRow
                    key={row.id}
                    row={row}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
          {hasNextPage && (
            <div className="flex justify-center border-t border-border p-3">
              <Button
                data-action-exempt="ui-state"
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
              >
                {isFetchingNextPage
                  ? t('activity.loadingMore')
                  : t('activity.loadMore')}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function DecisionShadowRow({ row }: { row: DecisionShadowLog }) {
  const { t } = useTranslation('agent')

  return (
    <TableRow data-testid={`decision-shadow-row-${row.id}`}>
      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
        {formatDateTime(row.createdAt)}
      </TableCell>
      <TableCell className="text-xs text-foreground">
        {t(`decisionShadow.useCases.${row.useCase}`)}
      </TableCell>
      <TableCell>
        {row.suggestion ? (
          <div className="space-y-0.5">
            <div className="font-mono text-xs text-foreground">
              {row.suggestion.choice}
            </div>
            {row.suggestion.confidence !== null && (
              <div className="text-xs text-muted-foreground">
                {t('decisionShadow.confidence')}:{' '}
                {row.suggestion.confidence.toFixed(2)}
              </div>
            )}
            {row.suggestion.rationale && (
              <div
                className="max-w-xs truncate text-xs text-muted-foreground"
                title={row.suggestion.rationale}
              >
                {row.suggestion.rationale}
              </div>
            )}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">
            {t('decisionShadow.noSuggestion')}
          </span>
        )}
      </TableCell>
      <TableCell>
        {row.actualOutcome ? (
          <div className="space-y-0.5">
            <div className="font-mono text-xs text-foreground">
              {row.actualOutcome.choice}
            </div>
            {row.actualOutcome.source && (
              <div className="text-xs text-muted-foreground">
                {row.actualOutcome.source}
              </div>
            )}
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell>
        {row.match === null ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : row.match ? (
          <Badge
            variant="outline"
            className="border-success/30 bg-success/10 text-success"
          >
            {t('decisionShadow.matchYes')}
          </Badge>
        ) : (
          <Badge
            variant="outline"
            className="border-warning/30 bg-warning/10 text-warning"
          >
            {t('decisionShadow.matchNo')}
          </Badge>
        )}
      </TableCell>
      <TableCell className="text-xs text-foreground whitespace-nowrap">
        {row.latencyMs === null ? '—' : `${row.latencyMs} ms`}
      </TableCell>
      <TableCell className="text-xs text-muted-foreground">
        {row.model ? `${row.provider} / ${row.model}` : row.provider}
      </TableCell>
      <TableCell className="max-w-xs">
        {row.error ? (
          <span className="text-xs text-destructive break-words">{row.error}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </TableCell>
      <TableCell>
        <span
          className="font-mono text-xs text-muted-foreground"
          title={row.traceId}
        >
          {row.traceId.slice(0, 12)}...
        </span>
      </TableCell>
    </TableRow>
  )
}
