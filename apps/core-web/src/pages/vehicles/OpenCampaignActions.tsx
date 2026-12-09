import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useResolveOpenNotice, type OpenVehicleNoticesResponse, type VehicleNotice } from '@/api/vehicle-notices'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { executeEntityAction } from '@/features/actions/entity-action'
import { createOpenCampaignsBulkActions, createVehicleNoticeActions } from '@/features/actions/vehicle-notice-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { NoticeResolveDialog } from './NoticeResolveDialog'
import { canManageVehicleNotices } from './vehicle-notice-model'

export type OpenCampaignRow = OpenVehicleNoticesResponse['data'][number]
type Status = 'DONE' | 'DISMISSED'

/** Resolve state of the "Offene Aktionen" list: row actions, the shared dialog and the bulk "Erledigt". */
export function useOpenCampaignActions(rows: readonly OpenCampaignRow[]) {
  const { t } = useTranslation('vehicles')
  const access = useAccess()
  const canManage = canManageVehicleNotices(access)
  const { mutateAsync, isPending } = useResolveOpenNotice()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [resolving, setResolving] = useState<OpenCampaignRow | null>(null)
  const selectedRows = useMemo(() => rows.filter((row) => selected.has(row.id)), [rows, selected])

  const resolveOne = useCallback(
    (row: OpenCampaignRow, status: Status, workshopOrderId?: string | null) =>
      mutateAsync({
        vehicleId: row.vehicle.id,
        id: row.id,
        data: workshopOrderId === undefined ? { status } : { status, workshop_order_id: workshopOrderId },
      }),
    [mutateAsync],
  )
  const run = useCallback(
    async (row: OpenCampaignRow, status: Status, workshopOrderId?: string | null) => {
      try {
        await resolveOne(row, status, workshopOrderId)
        toast.success(t('notices.resolved'))
        setResolving(null)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('notices.resolveFailed')))
      }
    },
    [resolveOne, t],
  )
  const bulkDone = useCallback(async () => {
    const targets = selectedRows
    const results = await Promise.allSettled(targets.map((row) => resolveOne(row, 'DONE')))
    const failed = targets.filter((_row, index) => results[index]?.status === 'rejected')
    setSelected(new Set(failed.map((row) => row.id)))
    if (failed.length === 0) toast.success(t('openCampaigns.bulk.done', { count: targets.length }))
    else
      toast.error(
        t('openCampaigns.bulk.partial', {
          failed: failed.length,
          count: targets.length,
        }),
      )
  }, [resolveOne, selectedRows, t])

  const toggle = useCallback(
    (id: string, checked: boolean) =>
      setSelected((current) => new Set([...current].filter((item) => item !== id).concat(checked ? [id] : []))),
    [],
  )
  const toggleAll = (checked: boolean) => setSelected(new Set(checked ? rows.map((row) => row.id) : []))

  return {
    canManage,
    busy: isPending,
    selected,
    selectedCount: selectedRows.length,
    toggle,
    toggleAll,
    resolving,
    closeDialog: () => setResolving(null),
    confirmDone: (row: OpenCampaignRow, orderId: string | null) => void run(row, 'DONE', orderId),
    startResolve: (row: OpenCampaignRow, status: Status) =>
      status === 'DONE' ? setResolving(row) : void run(row, 'DISMISSED'),
    bulkDone: () => void bulkDone(),
  }
}

export type OpenCampaignActionState = ReturnType<typeof useOpenCampaignActions>

/** "Erledigt" / "Verwerfen" on one row, same actions (and dismiss confirmation) as the vehicle detail. */
export function CampaignRowActions({ row, state }: { row: OpenCampaignRow; state: OpenCampaignActionState }) {
  const { t } = useTranslation('vehicles')
  const actions = createVehicleNoticeActions(t)
  const notice = row as unknown as VehicleNotice
  const ctx = {
    onEdit: () => undefined,
    onResolve: (_n: VehicleNotice, s: Status) => state.startResolve(row, s),
  }
  return (
    <div className='mt-2 flex flex-wrap gap-2'>
      <Button
        size='sm'
        variant='outline'
        disabled={state.busy}
        data-action-id={actions.markDone.id}
        onClick={() => void actions.markDone.run(notice, ctx)}
      >
        {t('notices.markDone')}
      </Button>
      <Button
        size='sm'
        variant='ghost'
        disabled={state.busy}
        data-action-id={actions.dismiss.id}
        onClick={() => executeEntityAction(actions.dismiss, notice, ctx)}
      >
        {t('notices.dismiss')}
      </Button>
    </div>
  )
}

export function CampaignSelectBox({ row, state }: { row: OpenCampaignRow; state: OpenCampaignActionState }) {
  const { t } = useTranslation('vehicles')
  return (
    <div className='flex min-h-11 min-w-11 items-center justify-center'>
      <Checkbox
        className='h-5 w-5 max-sm:h-11 max-sm:w-11'
        checked={state.selected.has(row.id)}
        aria-label={`${t('openCampaigns.selectRow')}: ${row.title}`}
        onCheckedChange={(checked) => state.toggle(row.id, checked === true)}
      />
    </div>
  )
}

/** Select-all and the bulk "Erledigt" button above the list. */
export function CampaignBulkBar({ rows, state }: { rows: readonly OpenCampaignRow[]; state: OpenCampaignActionState }) {
  const { t } = useTranslation('vehicles')
  if (!state.canManage || rows.length === 0) return null
  const bulk = createOpenCampaignsBulkActions(t).markDone
  const allSelected = rows.length > 0 && rows.every((row) => state.selected.has(row.id))
  return (
    <div className='flex flex-wrap items-center gap-2'>
      <div className='flex min-h-11 items-center gap-2 text-sm'>
        <Checkbox
          id='open-campaigns-select-all'
          checked={allSelected}
          onCheckedChange={(checked) => state.toggleAll(checked === true)}
        />
        <Label htmlFor='open-campaigns-select-all' className='flex min-h-11 cursor-pointer items-center'>
          {t('openCampaigns.selectAll')}
        </Label>
      </div>
      {state.selectedCount > 0 ? (
        <>
          <span className='text-sm text-muted-foreground'>
            {t('openCampaigns.selected', { count: state.selectedCount })}
          </span>
          <Button
            size='sm'
            disabled={state.busy}
            data-action-id={bulk.id}
            onClick={() =>
              executeEntityAction(bulk, state.selectedCount, {
                onBulkDone: state.bulkDone,
              })
            }
          >
            {bulk.label}
          </Button>
        </>
      ) : null}
    </div>
  )
}

/** The vehicle detail's resolve dialog; only the order the notice is planned on is offered here. */
export function CampaignResolveDialog({ state }: { state: OpenCampaignActionState }) {
  const row = state.resolving
  if (!row) return null
  const orders = row.workshop_order_id
    ? [
        {
          id: row.workshop_order_id,
          order_number: row.workshop_order_number,
          status: 'OPEN',
        },
      ]
    : []
  return (
    <NoticeResolveDialog
      open
      plannedOrderId={row.workshop_order_id ?? null}
      orders={orders}
      busy={state.busy}
      onOpenChange={(open) => {
        if (!open) state.closeDialog()
      }}
      onConfirm={(orderId) => state.confirmDone(row, orderId)}
    />
  )
}
