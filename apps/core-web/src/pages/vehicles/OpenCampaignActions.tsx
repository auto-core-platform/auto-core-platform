import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useResolveOpenNotice, type VehicleNotice } from '@/api/vehicle-notices'
import { Button } from '@/components/ui/button'
import { executeEntityAction } from '@/features/actions/entity-action'
import { createOpenCampaignsBulkActions, createVehicleNoticeActions } from '@/features/actions/vehicle-notice-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { NoticeResolveDialog, type NoticeResolveConfirm } from './NoticeResolveDialog'
import { isPlannableOnOpenOrder, type OpenCampaignRow } from './open-campaign-planning'
import { buildResolveBody, canManageVehicleNotices, isOpenNotice } from './vehicle-notice-model'

type Status = 'DONE' | 'DISMISSED'
type ResolveTarget = { rows: readonly OpenCampaignRow[]; status: Status; bulk: boolean }

/** Resolve state of the "Offene Aktionen" list: row actions, the shared dialog and the bulk "Erledigt". */
export function useOpenCampaignActions(rows: readonly OpenCampaignRow[], canPlan: boolean) {
  const { t } = useTranslation('vehicles')
  const access = useAccess()
  const canManage = canManageVehicleNotices(access)
  const { mutateAsync, isPending } = useResolveOpenNotice()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [resolving, setResolving] = useState<ResolveTarget | null>(null)
  const selectableRows = useMemo(
    () => rows.filter((row) => (canManage && isOpenNotice(row)) || (canPlan && isPlannableOnOpenOrder(row))),
    [rows, canManage, canPlan],
  )
  const selectedRows = useMemo(() => rows.filter((row) => selected.has(row.id)), [rows, selected])

  const confirm = useCallback(
    async ({ rows: targets, status, bulk }: ResolveTarget, result: NoticeResolveConfirm) => {
      const results = await Promise.allSettled(
        targets.map((row) =>
          mutateAsync({ vehicleId: row.vehicle.id, id: row.id, data: buildResolveBody(status, result) }),
        ),
      )
      const failed = targets.filter((_row, index) => results[index]?.status === 'rejected')
      if (bulk) setSelected(new Set(failed.map((row) => row.id)))
      setResolving(null)
      if (!bulk) {
        const rejected = results[0]
        if (rejected?.status === 'rejected') toast.error(getErrorMessage(rejected.reason, t('notices.resolveFailed')))
        else toast.success(t('notices.resolved'))
      } else if (failed.length === 0) toast.success(t('openCampaigns.bulk.done', { count: targets.length }))
      else toast.error(t('openCampaigns.bulk.partial', { failed: failed.length, count: targets.length }))
    },
    [mutateAsync, t],
  )

  const toggle = useCallback(
    (id: string) =>
      setSelected((current) => {
        const next = new Set(current)
        if (!next.delete(id)) next.add(id)
        return next
      }),
    [],
  )
  const allSelected = selectableRows.length > 0 && selectableRows.every((row) => selected.has(row.id))
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(selectableRows.map((row) => row.id)))

  return {
    canManage,
    busy: isPending,
    selected,
    setSelected,
    isSelectable: (row: OpenCampaignRow) => selectableRows.includes(row),
    canResolve: (row: OpenCampaignRow) => canManage && isOpenNotice(row),
    selectableCount: selectableRows.length,
    selectedCount: selectedRows.length,
    toggle,
    toggleAll,
    resolving,
    closeDialog: () => setResolving(null),
    confirm: (result: NoticeResolveConfirm) => (resolving ? void confirm(resolving, result) : undefined),
    startResolve: (row: OpenCampaignRow, status: Status) => setResolving({ rows: [row], status, bulk: false }),
    bulkDone: () => setResolving({ rows: selectedRows, status: 'DONE', bulk: true }),
  }
}

export type OpenCampaignActionState = ReturnType<typeof useOpenCampaignActions>

/** "Erledigt" / "Verwerfen" on one row, same actions as the vehicle detail. */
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

/** The "n selected" counter and the bulk "Erledigt" button; shown once rows are selected. */
export function CampaignBulkDone({ state }: { state: OpenCampaignActionState }) {
  const { t } = useTranslation('vehicles')
  if (!state.canManage || state.selectedCount === 0) return null
  const bulk = createOpenCampaignsBulkActions(t).markDone
  return (
    <>
      <span className='text-sm text-muted-foreground'>{t('openCampaigns.selected', { count: state.selectedCount })}</span>
      <Button
        className='min-h-11'
        disabled={state.busy}
        data-action-id={bulk.id}
        onClick={() => executeEntityAction(bulk, state.selectedCount, { onBulkDone: state.bulkDone })}
      >
        {bulk.label}
      </Button>
    </>
  )
}

/** The vehicle detail's resolve dialog; one row offers its planned order, a selection only "Ohne Auftrag". */
export function CampaignResolveDialog({ state }: { state: OpenCampaignActionState }) {
  const target = state.resolving
  if (!target) return null
  const single = target.rows.length === 1 ? target.rows[0] : undefined
  const orders = single?.workshop_order_id
    ? [{ id: single.workshop_order_id, order_number: single.workshop_order_number, status: 'OPEN' }]
    : []
  return (
    <NoticeResolveDialog
      open
      status={target.status}
      plannedOrderId={single?.workshop_order_id ?? null}
      orders={orders}
      busy={state.busy}
      onOpenChange={(open) => {
        if (!open) state.closeDialog()
      }}
      onConfirm={state.confirm}
    />
  )
}
