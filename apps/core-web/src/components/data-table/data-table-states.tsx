import { useContext, type MouseEvent, type ReactNode } from 'react'
import type { ColumnFiltersState } from '@tanstack/react-table'
import { AlertCircle, Clock3, Loader2Icon, SearchX } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { TableCell, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { motionKindOf } from '@/lib/motion-tokens'
import { DataTableSuggestionContext, DataTableSuggestions } from './data-table-suggestions'

export type { DataTablePendingRowMeta } from './data-table-loading'
export { isDataTablePendingRow } from './data-table-loading'

export type DataTableEmptyState = {
  message: string
  action?: ReactNode
  /** Show this even while a search or filter is active, instead of the "no matches" message and reset button. */
  whenFiltered?: boolean
  /** Label of the reset button under "no matches"; defaults to "Reset filters". */
  resetLabel?: string
}

interface DataTableEmptyRowProps {
  colSpan: number
  fallbackMessage: string
  /** Without `whenFiltered` shown only while no search or filter is active; a filtered-empty table says there are no results. */
  emptyState?: DataTableEmptyState
  columnFilters: ColumnFiltersState
  globalFilter?: string
  onApplySearch?: (term: string) => void
  /** Clears search and filters; offered next to the "no matches" message. */
  onReset?: () => void
}

/** The search box writes to its column filter when the table has a `searchColumn`, else to the global filter. */
function searchTermOf(searchColumn: string | undefined, columnFilters: ColumnFiltersState, globalFilter?: string): string {
  const fromColumn = searchColumn ? columnFilters.find((filter) => filter.id === searchColumn)?.value : undefined
  return typeof fromColumn === 'string' ? fromColumn : (globalFilter ?? '')
}

/** A page's empty state applies to an unfiltered table (or always with `whenFiltered`); otherwise reset is offered. */
function resolveEmptyRow(emptyState: DataTableEmptyState | undefined, isFiltered: boolean, isDefaultMessage: boolean) {
  const shown = isFiltered && !emptyState?.whenFiltered ? undefined : emptyState
  return { shown, offersReset: isFiltered && !shown && isDefaultMessage }
}

function DataTableFilterReset({ label, onReset }: { label?: string; onReset: () => void }) {
  const { t } = useTranslation('common')
  return (
    <EmptyContent>
      <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onReset}>
        {label ?? t('dataTable.resetFilters')}
      </Button>
    </EmptyContent>
  )
}

export function DataTableEmptyRow({ colSpan, fallbackMessage, emptyState, columnFilters, globalFilter, onApplySearch, onReset }: DataTableEmptyRowProps) {
  const { t } = useTranslation('common')
  const isFiltered = columnFilters.length > 0 || Boolean(globalFilter)
  const suggestions = useContext(DataTableSuggestionContext)
  const term = searchTermOf(suggestions?.searchColumn, columnFilters, globalFilter)
  const shownTerm = term.trim()
  // A page that sets its own `emptyStateMessage` (and reset) keeps its copy; only the default gets the term and reset button.
  const isDefaultMessage = fallbackMessage === t('dataTable.noResults')
  const { shown, offersReset } = resolveEmptyRow(emptyState, isFiltered, isDefaultMessage)
  const message = shown?.message ?? (isFiltered && isDefaultMessage && shownTerm ? t('dataTable.noMatches', { term: shownTerm }) : fallbackMessage)

  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={colSpan} className="p-0">
        <Empty className="border-0 py-10 md:py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchX aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle className="break-words">{message}</EmptyTitle>
          </EmptyHeader>
          {shown?.action ? <EmptyContent>{shown.action}</EmptyContent> : null}
          {offersReset && onReset ? (
            <DataTableFilterReset label={emptyState?.resetLabel} onReset={onReset} />
          ) : null}
          {suggestions?.type && term && onApplySearch ? (
            <DataTableSuggestions term={term} onApplySearch={onApplySearch} />
          ) : null}
        </Empty>
      </TableCell>
    </TableRow>
  )
}

type DataTableStaleStatusProps = {
  visible: boolean
  className?: string
}

/** Textual stale/loading status for assistive tech and sighted users during a stale preview. */
export function DataTableStaleStatus({ visible, className }: DataTableStaleStatusProps) {
  const { t } = useTranslation('common')
  if (!visible) return null
  return (
    <p className={cn('text-xs text-muted-foreground', className)} role="status">
      {t('dataTable.loading.stalePreview')}
    </p>
  )
}

type DataTableRefreshIndicatorProps = {
  visible: boolean
}

export function DataTableRefreshIndicator({ visible }: DataTableRefreshIndicatorProps) {
  const { t } = useTranslation('common')
  if (!visible) return null
  return (
    <div
      className="flex items-center gap-2 text-xs text-muted-foreground motion-reduce:transition-none"
      role="status"
      aria-live="polite"
    >
      <Spinner className="size-3.5" />
      <span>{t('dataTable.loading.refreshing')}</span>
    </div>
  )
}

type DataTableFetchErrorProps = {
  message: string
  onRetry?: () => void
}

/** Inline fetch error with optional retry, rendered outside the non-actionable preview region. */
export function DataTableFetchError({ message, onRetry }: DataTableFetchErrorProps) {
  const { t } = useTranslation('common')
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      <div className="flex items-start gap-2">
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </div>
      {onRetry ? (
        <Button type="button" variant="outline" size="sm" className="max-md:min-h-11" onClick={onRetry}>
          {t('dataTable.loading.retry')}
        </Button>
      ) : null}
    </div>
  )
}

type DataTablePendingIconProps = {
  label: string
}

export function DataTablePendingIcon({ label }: DataTablePendingIconProps) {
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <Clock3 className="size-4 motion-reduce:animate-none" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  )
}

type InteractionErrorMarkerProps = {
  message: string
  onRetry?: () => void
  /** Replaces "Reload" where the retry does something else, such as saving again. */
  retryLabel?: string
  /** A follow-up other than retry, such as opening the order a conflict refers to. */
  action?: { label: string; onClick: () => void }
  onDismiss?: () => void
  className?: string
  /** Extra follow-ups next to the action, such as a link to the record a conflict refers to. */
  children?: ReactNode
}

/** Visible, non-color-only error marker until retry, edit or dismiss (ADR-0036 R1). */
export function InteractionErrorMarker({ message, onRetry, retryLabel, action, onDismiss, className, children }: InteractionErrorMarkerProps) {
  const { t } = useTranslation('common')
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1 text-sm text-destructive',
        className,
      )}
    >
      <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
      {onRetry ? (
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={onRetry}>
          {retryLabel ?? t('dataTable.loading.retry')}
        </Button>
      ) : null}
      {action ? (
        <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={action.onClick}>
          {action.label}
        </Button>
      ) : null}
      {children}
      {onDismiss ? (
        <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={onDismiss}>
          {t('dataTable.loading.dismiss')}
        </Button>
      ) : null}
    </div>
  )
}

type SubmitButtonPendingProps = {
  pending: boolean
  label: string
  type?: 'button' | 'submit'
  disabled?: boolean
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void
  className?: string
  /** Id of the visible `DisabledReason` line under the button. */
  describedBy?: string
}

/** Keeps the label visible, blocks duplicate submit, leaves the rest of the page usable. */
export function SubmitButtonPending({
  pending,
  label,
  type = 'button',
  disabled,
  onClick,
  className,
  describedBy,
}: SubmitButtonPendingProps) {
  return (
    <Button type={type} disabled={disabled || pending} aria-busy={pending} aria-describedby={describedBy} onClick={onClick} className={className}>
      {pending ? (
        <Loader2Icon
          aria-hidden="true"
          data-motion-kind={motionKindOf('spinner')}
          className="mr-2 size-4 animate-spin motion-reduce:animate-none"
        />
      ) : null}
      {label}
    </Button>
  )
}
