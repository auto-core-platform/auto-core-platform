import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { useOpenVehicleNotices, type OpenNoticeFilters, type OpenVehicleNoticesResponse } from '@/api/vehicle-notices'
import { DataTableFetchError } from '@/components/data-table/data-table-states'
import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { createOpenCampaignsPagerActions } from '@/features/actions/vehicle-notice-actions'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'
import { cn } from '@/lib/utils'
import { translateEnum } from '@/lib/i18n/enum-labels'
import { formatIsoDateOnly, formatOdometerKm } from '@/lib/format'
import { getCampaignDueState, type CampaignDueState } from './open-campaign-due'
import { formatVehicleNoticeType } from './vehicle-notice-model'
import { OpenCampaignsSummary, StateSelect, stateFromSelectValue, type OpenCampaignStateFilter } from './OpenCampaignsSummary'

const PAGE_SIZE = 25

function FilterField({
  id,
  label,
  value,
  onChange,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <div className='space-y-1'>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}

function RemainingBadge({ state }: { state: CampaignDueState | null }) {
  const { t } = useTranslation('vehicles')
  if (!state) return null
  const label =
    state.kind === 'today'
      ? t('openCampaigns.due.today')
      : t(state.kind === 'overdue' ? 'openCampaigns.due.overdue' : 'openCampaigns.due.in', { count: state.days })
  return <Badge variant={state.kind === 'overdue' ? 'destructive' : 'outline'}>{label}</Badge>
}

function CampaignDue({ row }: { row: OpenVehicleNoticesResponse['data'][number] }) {
  const { t } = useTranslation('vehicles')
  const mileage = row.due_mileage ?? null
  if (!row.due_date && mileage === null) return null
  return (
    <div className='mt-1 flex flex-wrap items-center gap-x-3 gap-y-1' data-testid='open-campaign-due'>
      {row.due_date ? <span>{t('openCampaigns.due.on', { date: formatIsoDateOnly(row.due_date) })}</span> : null}
      <RemainingBadge state={getCampaignDueState(row.due_date)} />
      {mileage !== null ? <span>{t('openCampaigns.due.mileage', { mileage: formatOdometerKm(mileage) })}</span> : null}
    </div>
  )
}

function CampaignRow({ row }: { row: OpenVehicleNoticesResponse['data'][number] }) {
  const { t } = useTranslation('vehicles')
  return (
    <li className='rounded-md border p-3 text-sm'>
      <div className='flex flex-wrap items-center gap-2'>
        <Badge variant='outline'>{formatVehicleNoticeType(row.type)}</Badge>
        {row.external_ref ? <span className='font-mono text-xs'>{row.external_ref}</span> : null}
        <span className='break-words font-medium'>{row.title}</span>
        {row.status !== 'OPEN' ? <Badge variant='secondary'>{translateEnum('vehicleNoticeStatus', row.status)}</Badge> : null}
      </div>
      <CampaignDue row={row} />
      <div className='mt-1 flex flex-wrap items-center gap-x-3 text-muted-foreground'>
        <Link
          className='underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center'
          to={`/vehicles/${row.vehicle.id}`}
        >
          {[row.vehicle.make, row.vehicle.model].join(' ')}
          {row.vehicle.plate ? ` · ${row.vehicle.plate}` : ''}
        </Link>
        {row.workshop_order_id ? (
          <Link
            className='underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center'
            to={`/workshop/orders/${row.workshop_order_id}`}
          >
            {t('notices.planned', { number: row.workshop_order_number ?? '' })}
          </Link>
        ) : null}
      </div>
    </li>
  )
}

function CampaignsPager({
  page,
  pageCount,
  onPage,
}: {
  page: number
  pageCount: number
  onPage: (delta: -1 | 1) => void
}) {
  const { t } = useTranslation('vehicles')
  const pager = createOpenCampaignsPagerActions(t)
  const ctx = { onPage }
  return (
    <div className='flex items-center justify-between gap-2'>
      <Button
        variant='outline'
        disabled={page <= 1}
        data-action-id={pager.previous.id}
        onClick={() => void pager.previous.run(null, ctx)}
      >
        {t('openCampaigns.previous')}
      </Button>
      <span className='text-sm text-muted-foreground'>{t('openCampaigns.pageOf', { page, pageCount })}</span>
      <Button
        variant='outline'
        disabled={page >= pageCount}
        data-action-id={pager.next.id}
        onClick={() => void pager.next.run(null, ctx)}
      >
        {t('openCampaigns.next')}
      </Button>
    </div>
  )
}

function useCampaignFilters() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [search, setSearch] = useState('')
  // The code lives in the URL so a palette hit works while the list is already open.
  const code = searchParams.get('code') ?? ''
  const [make, setMake] = useState('')
  const [actionRef, setActionRef] = useState<string | undefined>()
  const [state, setState] = useState<OpenCampaignStateFilter>()
  const [page, setPage] = useState(1)
  const [seenCode, setSeenCode] = useState(code)
  if (seenCode !== code) {
    setSeenCode(code)
    setActionRef(undefined)
    setPage(1)
  }
  const setCode = (value: string) =>
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set('code', value)
        else next.delete('code')
        return next
      },
      { replace: true },
    )
  const setFilter = (apply: (value: string) => void) => (value: string) => {
    apply(value)
    setPage(1)
  }
  const filters: OpenNoticeFilters = {
    search: search.trim() || undefined,
    external_ref: code.trim() || undefined,
    make: make.trim() || undefined,
    action_ref: actionRef,
    state,
    page,
    limit: PAGE_SIZE,
  }
  return {
    search,
    onSearch: setFilter(setSearch),
    code,
    make,
    page,
    filters,
    actionRef,
    state,
    onAction: (ref: string | undefined) => {
      setActionRef(ref)
      setPage(1)
    },
    onState: setFilter((value) => setState(stateFromSelectValue(value))),
    onCode: setFilter(setCode),
    onMake: setFilter(setMake),
    onPage: (delta: -1 | 1) => setPage((current) => current + delta),
  }
}

function CampaignsStatus({
  isError,
  isLoading,
  isEmpty,
  filtered,
  onRetry,
}: {
  isError: boolean
  isLoading: boolean
  isEmpty: boolean
  filtered: boolean
  onRetry: () => void
}) {
  const { t } = useTranslation('vehicles')
  const { t: tCommon } = useTranslation('common')
  if (isError) return <DataTableFetchError message={t('openCampaigns.loadFailed')} onRetry={onRetry} />
  if (isLoading) {
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        {tCommon('shell.loading')}
      </p>
    )
  }
  return isEmpty ? (
    <Empty>
      <EmptyDescription>{t(filtered ? 'openCampaigns.emptyState' : 'openCampaigns.empty')}</EmptyDescription>
    </Empty>
  ) : null
}

/** "Offene Aktionen": open campaigns and recalls across vehicles, filtered by campaign code and make. */
export default function OpenCampaignsList() {
  const { t } = useTranslation('vehicles')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicles')
  }, [])
  const { search, onSearch, code, make, page, filters, actionRef, state, onAction, onState, onCode, onMake, onPage } = useCampaignFilters()
  const query = useOpenVehicleNotices(filters)
  const rows = query.data?.data ?? []
  const pageCount = Math.max(1, Math.ceil((query.data?.total ?? 0) / PAGE_SIZE))

  return (
    <div className={cn('space-y-6', PHONE_TOUCH_CONTROLS)}>
      <PageHeader className='mb-0' title={t('openCampaigns.title')} />
      <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
        <FilterField
          id='open-campaigns-search'
          label={t('openCampaigns.filters.search')}
          value={search}
          onChange={onSearch}
        />
        <FilterField id='open-campaigns-code' label={t('openCampaigns.filters.code')} value={code} onChange={onCode} />
        <FilterField id='open-campaigns-make' label={t('openCampaigns.filters.make')} value={make} onChange={onMake} />
        <StateSelect value={state} onChange={onState} />
      </div>
      <OpenCampaignsSummary
        actions={query.data?.actions ?? []}
        actionsTotal={query.data?.actions_total ?? 0}
        selectedRef={actionRef}
        onSelect={onAction}
      />
      {query.isSuccess ? (
        <p className='text-sm text-muted-foreground' data-testid='open-campaigns-total'>
          {t('openCampaigns.total', { count: query.data.total })}
        </p>
      ) : null}
      <CampaignsStatus
        isError={query.isError}
        isLoading={query.isPending}
        isEmpty={query.isSuccess && rows.length === 0}
        filtered={state !== undefined || actionRef !== undefined || [search, code, make].some((value) => value.trim() !== '')}
        onRetry={() => void query.refetch()}
      />
      <ul className='space-y-3' data-testid='open-campaigns-list'>
        {rows.map((row) => (
          <CampaignRow key={row.id} row={row} />
        ))}
      </ul>
      {pageCount > 1 ? <CampaignsPager page={page} pageCount={pageCount} onPage={onPage} /> : null}
    </div>
  )
}
