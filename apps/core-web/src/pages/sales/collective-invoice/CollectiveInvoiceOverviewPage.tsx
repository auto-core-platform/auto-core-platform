import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import { useCollectiveInvoiceOverview, type CollectiveInvoiceOverviewRow } from '@/api/collective-invoice'
import { centsToAmount, toCents } from '@/components/finance/bank-suggestion-combination'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CardSkeleton } from '@/components/ui/skeleton-presets'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'
import { formatDate } from '@/lib/format'
import { cn, formatCurrency } from '@/lib/utils'
import { PageSwitch } from '@/pages/sales/PageSwitch'
import { isTickable } from './collective-invoice-reason'
import { CollectiveInvoiceRunPanel } from './CollectiveInvoiceRunPanel'
import { CollectiveOverviewIssueBar } from './CollectiveOverviewIssueBar'
import { CollectiveOverviewList } from './CollectiveOverviewList'
import { useCollectiveInvoiceRun, type CollectiveInvoiceRun } from './use-collective-invoice-run'
import { useOverviewFilters, type OverviewFilters } from './use-overview-filters'

const CONTROL = 'h-11 w-full rounded-md border bg-background px-3 text-base md:text-sm'
const NO_ROWS: readonly CollectiveInvoiceOverviewRow[] = []

function CompanySelect({ filters, disabled }: { filters: OverviewFilters; disabled: boolean }) {
  const { t } = useTranslation('sales')
  const id = useId()
  if (filters.companies.length < 2) return null
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{t('invoices.collective.overview.company')}</Label>
      <Select value={filters.companyId} onValueChange={filters.setCompany} disabled={disabled}>
        <SelectTrigger id={id} className="min-h-11 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {filters.companies.map((company) => (
            <SelectItem key={company.id} value={company.id}>
              {company.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

type FilterBarProps = { filters: OverviewFilters; disabled: boolean; loading: boolean; onReload: () => void }

function FilterBar({ filters, disabled, loading, onReload }: FilterBarProps) {
  const { t } = useTranslation('sales')
  const id = useId()
  return (
    <div className="grid items-end gap-2 sm:grid-cols-3">
      <CompanySelect filters={filters} disabled={disabled} />
      <div className="space-y-1">
        <Label htmlFor={id}>{t('invoices.collective.month')}</Label>
        <input
          id={id}
          type="month"
          className={CONTROL}
          value={filters.monthText}
          disabled={disabled}
          data-list-filter
          onChange={(event) => filters.setMonth(event.target.value)}
        />
      </div>
      <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" disabled={disabled || loading} onClick={onReload}>
        <RefreshCw className={cn(loading && 'animate-spin')} aria-hidden="true" />
        {t('invoices.collective.overview.reload')}
      </Button>
    </div>
  )
}

/** Rows, load state and reload; without a company there is nothing to ask the server. */
function useOverview(filters: OverviewFilters) {
  const query = useCollectiveInvoiceOverview(filters.selection)
  const { sites, selection } = filters
  const { isError, isPending } = selection ? query : sites
  return {
    overview: query.data,
    isError,
    isPending,
    isFetching: sites.isPending || query.isFetching,
    reload: () => void (selection ? query.refetch() : sites.refetch()),
  }
}

function LoadState({ isError, isPending, isEmpty }: { isError: boolean; isPending: boolean; isEmpty: boolean }) {
  const { t } = useTranslation(['sales', 'common'])
  if (isError) return <p role="alert" className="text-sm text-destructive">{t('invoices.collective.overview.loadFailed')}</p>
  if (isPending) {
    return (
      <div aria-busy="true">
        <span className="sr-only">{t('common:shell.loading')}</span>
        <CardSkeleton />
      </div>
    )
  }
  return isEmpty ? <Empty><EmptyDescription>{t('invoices.collective.overview.empty')}</EmptyDescription></Empty> : null
}

/**
 * The ticked rows. They always come from the rows on screen that can be issued now: a new block or a missing setting does
 * not change the fingerprint, and such a row must not be issued.
 */
function useTicks(rows: readonly CollectiveInvoiceOverviewRow[]) {
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set())
  const selected = useMemo(() => rows.filter((row) => isTickable(row) && ticks.has(row.fingerprint)), [rows, ticks])
  const tick = (fingerprints: readonly string[], ticked: boolean) =>
    setTicks((current) => {
      const others = [...current].filter((entry) => !fingerprints.includes(entry))
      return new Set(ticked ? [...others, ...fingerprints] : others)
    })
  return { selected, tick, clear: () => setTicks(new Set()) }
}

/** Asks before confirmed rows without an answer are left behind. */
function useLeaveQuestion(run: CollectiveInvoiceRun) {
  const { t } = useTranslation('sales')
  useUnsavedLeaveGuard(
    () => run.hasOpen,
    (proceed) =>
      requestEntityActionConfirm({
        title: t('invoices.collective.overview.leaveTitle'),
        description: t('invoices.collective.overview.leaveText'),
        confirmLabel: t('invoices.collective.overview.leaveConfirm'),
        cancelLabel: t('invoices.collective.overview.leaveStay'),
        onConfirm: () => {
          run.stop()
          proceed()
        },
      }),
  )
}

/** Last look before the numbers are given: how many invoices, how much, and with which date. */
function useConfirmedStart(run: CollectiveInvoiceRun, onStart: () => void) {
  const { t } = useTranslation('sales')
  return (rows: readonly CollectiveInvoiceOverviewRow[], month: string) => {
    const cents = rows.reduce((sum, row) => sum + toCents(row.total_gross), 0)
    requestEntityActionConfirm({
      title: t('invoices.collective.overview.confirmTitle'),
      description: t('invoices.collective.overview.confirmText', {
        count: rows.length,
        total: formatCurrency(centsToAmount(cents)),
        date: formatDate(new Date()),
      }),
      confirmLabel: t('invoices.collective.confirm.submit'),
      onConfirm: () => {
        onStart()
        void run.start(rows, month)
      },
    })
  }
}

/** All collective invoices of a company and month: check them, tick them, issue them one after the other (AUT-4540). */
export default function CollectiveInvoiceOverviewPage() {
  const { t } = useTranslation('sales')
  const filters = useOverviewFilters()
  const { overview, isError, isPending, isFetching, reload } = useOverview(filters)
  const rows = overview?.rows ?? NO_ROWS
  const { selected, tick, clear } = useTicks(rows)
  // Issued rows leave the list, so a later page would skip rows.
  const run = useCollectiveInvoiceRun(() => filters.setPage(1))
  const confirmStart = useConfirmedStart(run, clear)
  useLeaveQuestion(run)
  const hasRows = rows.length > 0

  return (
    <div className="space-y-4 pb-20 sm:pb-0">
      <PageHeader
        className="mb-0"
        title={t('invoices.collective.overview.title')}
        badge={<InfoHint label={t('invoices.collective.overview.scopeHint.label')}>{t('invoices.collective.overview.scopeHint.text')}</InfoHint>}
      />
      <FilterBar filters={filters} disabled={run.busy} loading={isFetching} onReload={reload} />
      <LoadState isError={isError} isPending={isPending} isEmpty={!hasRows} />
      {overview && hasRows ? (
        <>
          <CollectiveOverviewList
            overview={overview}
            companyId={filters.companyId ?? ''}
            selected={new Set(selected.map(({ fingerprint }) => fingerprint))}
            disabled={run.busy}
            onTick={tick}
          />
          <PageSwitch page={overview.page} pageCount={overview.page_count} disabled={run.busy} onPage={filters.setPage} />
        </>
      ) : null}
      {hasRows || run.busy || run.hasOpen ? (
        <CollectiveOverviewIssueBar run={run} selectedCount={selected.length} onIssue={() => overview && confirmStart(selected, overview.month)} />
      ) : null}
      <CollectiveInvoiceRunPanel items={run.items} busy={run.busy} />
    </div>
  )
}
