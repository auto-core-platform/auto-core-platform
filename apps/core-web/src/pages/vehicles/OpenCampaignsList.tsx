import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { useOpenNoticeMakes, useOpenVehicleNotices, type OpenNoticeContact, type OpenNoticeFilters, type OpenNoticeOwnership, type OpenVehicleNoticesResponse } from '@/api/vehicle-notices'
import { Checkbox } from '@/components/ui/checkbox'
import { useAccess } from '@/access/use-access'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { DataTableFetchError } from '@/components/data-table/data-table-states'
import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  createOpenCampaignsPagerActions,
  createOpenCampaignsPlanningActions,
  createOpenCampaignsResetAction,
} from '@/features/actions/vehicle-notice-actions'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'
import { cn } from '@/lib/utils'
import { translateEnum } from '@/lib/i18n/enum-labels'
import { formatIsoDateOnly, formatOdometerKm } from '@/lib/format'
import { getCampaignDueState, type CampaignDueState } from './open-campaign-due'
import { CampaignBulkDone, CampaignResolveDialog, CampaignRowActions, useOpenCampaignActions, type OpenCampaignActionState } from './OpenCampaignActions'
import { CampaignContact, CampaignPlanAppointment } from './open-campaign-contact'
import { CampaignContactStand, CampaignFollowUpButton, CampaignFollowUpDialog, ContactSelect } from './open-campaign-follow-up'
import { useCampaignPlanning, type OpenCampaignRow } from './open-campaign-planning'
import { OwnershipBadge, OwnershipSelect, ownershipFromSelectValue } from './open-campaign-ownership'
import { formatVehicleNoticeType } from './vehicle-notice-model'
import { OpenCampaignsTypeFilter, typeFromParam, type OpenCampaignTypeFilter } from './OpenCampaignsTypeFilter'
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

const ALL_MAKES = '__all__'

function MakeSelect({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('vehicles')
  const makes = useOpenNoticeMakes().data ?? []
  return (
    <div className='space-y-1'>
      <Label htmlFor='open-campaigns-make'>{t('openCampaigns.filters.make')}</Label>
      <Select value={value || ALL_MAKES} onValueChange={(next) => onChange(next === ALL_MAKES ? '' : next)}>
        <SelectTrigger id='open-campaigns-make'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_MAKES}>{t('openCampaigns.filters.allMakes')}</SelectItem>
          {makes.map((option) => (
            <SelectItem key={option.key} value={option.key}>
              {option.label} ({option.count})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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

function CampaignDue({ row }: { row: OpenCampaignRow }) {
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

type Planning = ReturnType<typeof useCampaignPlanning>

function usePlanningActions(planning: Planning, state: OpenCampaignActionState) {
  const { t } = useTranslation('vehicles')
  const ctx = { onAddOne: planning.addOne, onSelectAll: state.toggleAll, onAddSelected: planning.addChosen }
  return { actions: createOpenCampaignsPlanningActions(t), ctx }
}

function OpenOrderInfo({ row, planning, state }: { row: OpenCampaignRow; planning: Planning; state: OpenCampaignActionState }) {
  const { t } = useTranslation('vehicles')
  const { actions, ctx } = usePlanningActions(planning, state)
  const action = actions.addToOrder
  const order = row.open_order
  if (!order || row.workshop_order_id || row.status !== 'OPEN') return null
  return (
    <div className='mt-1 flex flex-wrap items-center gap-x-3 gap-y-1'>
      <Link
        className='underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center'
        to={`/workshop/orders/${order.id}`}
      >
        {t('openCampaigns.openOrder', { number: order.order_number, status: translateEnum('status', order.status) })}
      </Link>
      {planning.canPlan ? (
        <Button
          size='sm'
          variant='outline'
          className='min-h-11'
          data-action-id={action.id}
          disabled={planning.isPending}
          onClick={() => void action.run(row, ctx)}
        >
          {t('openCampaigns.addToOrder')}
        </Button>
      ) : null}
    </div>
  )
}

type CampaignRowProps = {
  row: OpenCampaignRow
  planning: Planning
  state: OpenCampaignActionState
  onFollowUp: (row: OpenCampaignRow) => void
}

function CampaignRow({ row, planning, state, onFollowUp }: CampaignRowProps) {
  const { t } = useTranslation('vehicles')
  return (
    <li className='flex items-start gap-2 rounded-md border p-3 text-sm'>
      {state.isSelectable(row) ? (
        <Checkbox
          className='mt-1 shrink-0 max-sm:size-11 max-sm:rounded-md'
          checked={state.selected.has(row.id)}
          onCheckedChange={() => state.toggle(row.id)}
          aria-label={t('openCampaigns.selectRow', { title: row.title })}
        />
      ) : null}
      <div className='min-w-0 flex-1'>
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
          <OwnershipBadge vehicle={row.vehicle} />
          {row.workshop_order_id ? (
            <Link
              className='underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center'
              to={`/workshop/orders/${row.workshop_order_id}`}
            >
              {t('notices.planned', { number: row.workshop_order_number ?? '' })}
            </Link>
          ) : null}
        </div>
        <CampaignContact row={row} />
        <CampaignContactStand row={row} />
        <OpenOrderInfo row={row} planning={planning} state={state} />
        <div className='mt-2 flex flex-wrap gap-2 empty:hidden'>
          <CampaignPlanAppointment row={row} enabled={planning.canPlan} />
          <CampaignFollowUpButton row={row} onFollowUp={onFollowUp} />
          {state.canResolve(row) ? <CampaignRowActions row={row} state={state} /> : null}
        </div>
      </div>
    </li>
  )
}

function BulkPlanningBar({ planning, state }: { planning: Planning; state: OpenCampaignActionState }) {
  const { t } = useTranslation('vehicles')
  const { actions, ctx } = usePlanningActions(planning, state)
  if (state.selectableCount === 0) return null
  return (
    <div className='flex flex-wrap items-center gap-2'>
      <Button
        variant='outline'
        className='min-h-11'
        data-action-id={actions.selectAll.id}
        onClick={() => void actions.selectAll.run(null, ctx)}
      >
        {t('openCampaigns.selectAll')}
      </Button>
      {planning.canPlan && planning.plannableCount > 0 ? (
        <Button
          className='min-h-11'
          data-action-id={actions.addSelected.id}
          disabled={planning.isPending || planning.chosen.length === 0}
          onClick={() => void actions.addSelected.run(null, ctx)}
        >
          {t('openCampaigns.addSelected', { count: planning.chosen.length })}
        </Button>
      ) : null}
      <CampaignBulkDone state={state} />
    </div>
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
  if (pageCount <= 1) return null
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
  const [ownership, setOwnership] = useState<OpenNoticeOwnership>()
  const [contact, setContact] = useState<OpenNoticeContact>()
  const [page, setPage] = useState(1)
  const clampPage = useCallback((pageCount: number) => setPage((current) => Math.min(current, pageCount)), [])
  const [seenCode, setSeenCode] = useState(code)
  if (seenCode !== code) {
    setSeenCode(code)
    setActionRef(undefined)
    setPage(1)
  }
  const type = typeFromParam(searchParams.get('type'))
  const setParam = (key: string, value: string | undefined) =>
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  const setCode = (value: string) => setParam('code', value)
  const setFilter = (apply: (value: string) => void) => (value: string) => {
    apply(value)
    setPage(1)
  }
  const filters: OpenNoticeFilters = {
    search: search.trim() || undefined,
    external_ref: code.trim() || undefined,
    make: make || undefined,
    action_ref: actionRef,
    state,
    type,
    ownership,
    contact,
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
    clampPage,
    actionRef,
    state,
    type,
    onType: (value: OpenCampaignTypeFilter | undefined) => {
      setParam('type', value)
      setPage(1)
    },
    ownership,
    contact,
    onContact: (value: OpenNoticeContact | undefined) => {
      setContact(value)
      setPage(1)
    },
    onAction: (ref: string | undefined) => {
      setActionRef(ref)
      setPage(1)
    },
    onState: setFilter((value) => setState(stateFromSelectValue(value))),
    onOwnership: setFilter((value) => setOwnership(ownershipFromSelectValue(value))),
    onCode: setFilter(setCode),
    onMake: setFilter(setMake),
    onPage: (delta: -1 | 1) => setPage((current) => current + delta),
    onReset: () => {
      setSearch('')
      setMake('')
      setActionRef(undefined)
      setState(undefined)
      setOwnership(undefined)
      setContact(undefined)
      // One update: two functional updates in the same tick would overwrite each other.
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          next.delete('code')
          next.delete('type')
          return next
        },
        { replace: true },
      )
      setPage(1)
    },
  }
}

function useClampedPage(settled: boolean, pageCount: number, clampPage: (pageCount: number) => void) {
  useEffect(() => {
    if (settled) clampPage(pageCount)
  }, [settled, pageCount, clampPage])
}

function CampaignsStatus({
  isError,
  isLoading,
  isEmpty,
  f,
  onRetry,
}: {
  isError: boolean
  isLoading: boolean
  isEmpty: boolean
  f: CampaignFilterState
  onRetry: () => void
}) {
  const { t } = useTranslation('vehicles')
  const { t: tCommon } = useTranslation('common')
  const scope = useEmptyScope(f)
  const reset = createOpenCampaignsResetAction(t)
  const filtered = isFiltered(f)
  if (isError) return <DataTableFetchError message={t('openCampaigns.loadFailed')} onRetry={onRetry} />
  if (isLoading) {
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        {tCommon('shell.loading')}
      </p>
    )
  }
  if (!isEmpty) return null
  if (!filtered) {
    return (
      <Empty>
        <EmptyDescription>{t('openCampaigns.empty')}</EmptyDescription>
      </Empty>
    )
  }
  return (
    <Empty>
      <EmptyDescription>{scope ? t('openCampaigns.emptyFor', { scope }) : t('openCampaigns.emptyState')}</EmptyDescription>
      <Button
        variant='outline'
        className='min-h-11'
        data-action-id={reset.id}
        onClick={() => void reset.run(null, { onReset: f.onReset })}
      >
        {reset.label}
      </Button>
    </Empty>
  )
}

/** Names the text filters (make, code, search) that produced an empty list. */
function useEmptyScope(f: CampaignFilterState) {
  const { t } = useTranslation('vehicles')
  const makes = useOpenNoticeMakes().data ?? []
  const makeLabel = makes.find((option) => option.key === f.make)?.label ?? f.make
  return [
    f.make && t('openCampaigns.scope.make', { value: makeLabel }),
    f.code.trim() && t('openCampaigns.scope.code', { value: f.code.trim() }),
    f.search.trim() && t('openCampaigns.scope.search', { value: f.search.trim() }),
  ]
    .filter(Boolean)
    .join(' / ')
}

type CampaignFilterState = ReturnType<typeof useCampaignFilters>

function CampaignFilterGrid({ f }: { f: CampaignFilterState }) {
  const { t } = useTranslation('vehicles')
  return (
    <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3' data-list-filter>
      <FilterField id='open-campaigns-search' label={t('openCampaigns.filters.search')} value={f.search} onChange={f.onSearch} />
      <FilterField id='open-campaigns-code' label={t('openCampaigns.filters.code')} value={f.code} onChange={f.onCode} />
      <MakeSelect value={f.make} onChange={f.onMake} />
      <StateSelect value={f.state} onChange={f.onState} />
      <OwnershipSelect value={f.ownership} onChange={f.onOwnership} />
      <ContactSelect value={f.contact} onChange={f.onContact} />
    </div>
  )
}

function CampaignsTotal({ total }: { total: number | undefined }) {
  const { t } = useTranslation('vehicles')
  if (total === undefined) return null
  return (
    <p className='text-sm text-muted-foreground' data-testid='open-campaigns-total'>
      {t('openCampaigns.total', { count: total })}
    </p>
  )
}

/** Cards per action and the number of matching cases. */
function CampaignsOverview({ data, f }: { data: OpenVehicleNoticesResponse | undefined; f: CampaignFilterState }) {
  return (
    <>
      <OpenCampaignsSummary
        actions={data?.actions ?? []}
        actionsTotal={data?.actions_total ?? 0}
        selectedRef={f.actionRef}
        onSelect={f.onAction}
      />
      <CampaignsTotal total={data?.total} />
    </>
  )
}

function isFiltered(f: CampaignFilterState) {
  return f.state !== undefined || f.type !== undefined || f.ownership !== undefined || f.contact !== undefined || f.actionRef !== undefined || [f.search, f.code, f.make].some((value) => value.trim() !== '')
}

/** "Offene Aktionen": open campaigns and recalls across vehicles, filtered by campaign code and make. */
export default function OpenCampaignsList() {
  const { t } = useTranslation('vehicles')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicles')
  }, [])
  const f = useCampaignFilters()
  const query = useOpenVehicleNotices(f.filters)
  const rows = query.data?.data ?? []
  const pageCount = Math.max(1, Math.ceil((query.data?.total ?? 0) / PAGE_SIZE))
  useClampedPage(query.isSuccess && !query.isPlaceholderData, pageCount, f.clampPage)
  const canPlan = canOpenBackOfficeDetail(useAccess())
  const state = useOpenCampaignActions(rows, canPlan)
  const planning = useCampaignPlanning(rows, canPlan, state)
  const [followUpRow, setFollowUpRow] = useState<OpenCampaignRow | null>(null)

  return (
    <div className={cn('space-y-6', PHONE_TOUCH_CONTROLS)}>
      <CampaignResolveDialog state={state} />
      <CampaignFollowUpDialog row={followUpRow} onClose={() => setFollowUpRow(null)} />
      <PageHeader className='mb-0' title={t('openCampaigns.title')} />
      <CampaignFilterGrid f={f} />
      <OpenCampaignsTypeFilter value={f.type} filters={f.filters} onChange={f.onType} />
      <CampaignsOverview data={query.data} f={f} />
      <CampaignsStatus
        isError={query.isError}
        isLoading={query.isPending}
        isEmpty={query.isSuccess && rows.length === 0}
        f={f}
        onRetry={() => void query.refetch()}
      />
      <BulkPlanningBar planning={planning} state={state} />
      <ul className='space-y-3' data-testid='open-campaigns-list'>
        {rows.map((row) => (
          <CampaignRow key={row.id} row={row} planning={planning} state={state} onFollowUp={setFollowUpRow} />
        ))}
      </ul>
      <CampaignsPager page={f.page} pageCount={pageCount} onPage={f.onPage} />
    </div>
  )
}
