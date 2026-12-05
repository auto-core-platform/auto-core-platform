import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuthSession } from '@/api/auth-session'
import { useResolveVehicleNotice, useVehicleNotices, type VehicleNotice } from '@/api/vehicle-notices'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS, executeEntityAction } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamDispatch, useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import {
  createVehicleNoticeActions,
  vehicleNoticeChildActionId,
  type VehicleNoticeActionContext,
} from '@/features/actions/vehicle-notice-actions'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { translateEnum } from '@/lib/i18n/enum-labels'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime, formatIsoDateOnly } from '@/lib/format'
import { NoticeResolveDialog, type NoticeOrderChoice } from './NoticeResolveDialog'
import { VehicleNoticeDialog } from './VehicleNoticeDialog'
import { canManageVehicleNotices, formatVehicleNoticeType, isOpenNotice } from './vehicle-notice-model'

type NoticeRowProps = {
  notice: VehicleNotice
  canManage: boolean
  busy: boolean
  ctx: VehicleNoticeActionContext
}

function NoticeStatusLine({ notice }: { notice: VehicleNotice }) {
  const { t } = useTranslation('vehicles')
  if (isOpenNotice(notice)) {
    return notice.due_date ? (
      <div className='text-muted-foreground'>{t('notices.dueOn', { date: formatIsoDateOnly(notice.due_date) })}</div>
    ) : null
  }
  return (
    <div className='flex flex-wrap items-center gap-x-2 text-muted-foreground'>
      <span>
        {translateEnum('vehicleNoticeStatus', notice.status)}
        {notice.resolved_at ? ` · ${formatDateTime(notice.resolved_at)}` : ''}
      </span>
      {notice.workshop_order_id ? (
        <Link
          className='underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center'
          to={`/workshop/orders/${notice.workshop_order_id}`}
        >
          {t('notices.orderLink', {
            number: notice.workshop_order_number ?? '',
          })}
        </Link>
      ) : null}
    </div>
  )
}

function NoticeActions({ notice, busy, ctx }: Pick<NoticeRowProps, 'notice' | 'busy' | 'ctx'>) {
  const { t } = useTranslation('vehicles')
  const actions = createVehicleNoticeActions(t)
  return (
    <div className='flex flex-wrap gap-2 pt-1'>
      {actions.edit.isEnabled(notice) ? (
        <Button
          size='sm'
          variant='outline'
          disabled={busy}
          data-action-id={actions.edit.id}
          onClick={() => void actions.edit.run(notice, ctx)}
        >
          {t('notices.edit')}
        </Button>
      ) : null}
      {actions.markDone.isEnabled(notice) ? (
        <Button
          size='sm'
          variant='outline'
          disabled={busy}
          data-action-id={actions.markDone.id}
          onClick={() => void actions.markDone.run(notice, ctx)}
        >
          {t('notices.markDone')}
        </Button>
      ) : null}
      <Button
        size='sm'
        variant='ghost'
        disabled={busy}
        data-action-id={actions.dismiss.id}
        onClick={() => executeEntityAction(actions.dismiss, notice, ctx)}
      >
        {t('notices.dismiss')}
      </Button>
    </div>
  )
}

function NoticeRow({ notice, canManage, busy, ctx }: NoticeRowProps) {
  const open = isOpenNotice(notice)
  return (
    <li className='space-y-1 text-sm' data-notice-status={notice.status}>
      <div className='flex flex-wrap items-center gap-2'>
        <Badge variant={open && notice.type !== 'REMARK' ? 'destructive' : 'outline'}>
          {formatVehicleNoticeType(notice.type)}
        </Badge>
        {notice.external_ref ? <span className='font-mono text-xs'>{notice.external_ref}</span> : null}
        <span className='break-words font-medium'>{notice.title}</span>
      </div>
      {notice.body ? <p className='whitespace-pre-wrap break-words text-muted-foreground'>{notice.body}</p> : null}
      <NoticeStatusLine notice={notice} />
      {canManage && open ? <NoticeActions notice={notice} busy={busy} ctx={ctx} /> : null}
    </li>
  )
}

type SectionDialog = { kind: 'edit'; notice: VehicleNotice | null } | { kind: 'resolve'; notice: VehicleNotice }

function useNoticeActionDispatch(
  notices: VehicleNotice[],
  loaded: boolean,
  canManage: boolean,
  ctx: VehicleNoticeActionContext,
  actions: ReturnType<typeof createVehicleNoticeActions>,
) {
  const dispatch = useCallback(
    (actionId: string) => {
      const byAction = [actions.edit, actions.markDone, actions.dismiss]
      const action = byAction.find((candidate) => actionId.startsWith(`${candidate.id}.`))
      if (!action) return false
      if (!loaded) return false
      const notice = notices.find((item) => vehicleNoticeChildActionId(action.id, item.id) === actionId)
      if (notice && canManage && action.isEnabled(notice)) executeEntityAction(action, notice, ctx)
      return true
    },
    [actions, canManage, ctx, loaded, notices],
  )
  useActionParamDispatch(dispatch)
}

type NoticeResolution = {
  ctx: VehicleNoticeActionContext
  dialog: SectionDialog | null
  setDialog: (dialog: SectionDialog | null) => void
  runResolve: (notice: VehicleNotice, status: 'DONE' | 'DISMISSED', workshopOrderId?: string | null) => Promise<void>
}

/** Dialog state and the resolve call shared by the panel buttons and the Cmd+K links. */
function useNoticeResolution(
  resolveAsync: ReturnType<typeof useResolveVehicleNotice>['mutateAsync'],
): NoticeResolution {
  const { t } = useTranslation('vehicles')
  const [dialog, setDialog] = useState<SectionDialog | null>(null)
  const runResolve = useCallback(
    async (notice: VehicleNotice, status: 'DONE' | 'DISMISSED', workshopOrderId?: string | null) => {
      try {
        await resolveAsync({
          id: notice.id,
          data: workshopOrderId === undefined ? { status } : { status, workshop_order_id: workshopOrderId },
        })
        toast.success(t('notices.resolved'))
        setDialog(null)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('notices.resolveFailed')))
      }
    },
    [resolveAsync, t],
  )

  const ctx = useMemo<VehicleNoticeActionContext>(
    () => ({
      onEdit: (target) => setDialog({ kind: 'edit', notice: target }),
      onResolve: (target, status) =>
        status === 'DONE' ? setDialog({ kind: 'resolve', notice: target }) : void runResolve(target, status),
    }),
    [runResolve],
  )

  return { ctx, dialog, setDialog, runResolve }
}

function NoticeDialogs({
  vehicleId,
  dialog,
  orders,
  busy,
  onClose,
  onConfirmDone,
}: {
  vehicleId: string
  dialog: SectionDialog | null
  orders: readonly NoticeOrderChoice[]
  busy: boolean
  onClose: () => void
  onConfirmDone: (notice: VehicleNotice, orderId: string | null) => void
}) {
  const closeOnDismiss = (next: boolean) => {
    if (!next) onClose()
  }
  return (
    <>
      <VehicleNoticeDialog
        vehicleId={vehicleId}
        notice={dialog?.kind === 'edit' ? dialog.notice : null}
        open={dialog?.kind === 'edit'}
        onOpenChange={closeOnDismiss}
      />
      {dialog?.kind === 'resolve' ? (
        <NoticeResolveDialog
          open
          plannedOrderId={dialog.notice.workshop_order_id ?? null}
          orders={orders}
          busy={busy}
          onOpenChange={closeOnDismiss}
          onConfirm={(orderId) => onConfirmDone(dialog.notice, orderId)}
        />
      ) : null}
    </>
  )
}

function NoticeListState({ isError, isEmpty }: { isError: boolean; isEmpty: boolean }) {
  const { t } = useTranslation('vehicles')
  if (isError) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('notices.loadFailed')}
      </p>
    )
  }
  return isEmpty ? <p className='text-sm text-muted-foreground'>{t('notices.empty')}</p> : null
}

/** Notices panel of the vehicle detail: open notices first, create/edit remarks and warnings, close campaigns. */
export function VehicleNoticesSection({
  vehicleId,
  orders = [],
}: {
  vehicleId: string
  /** The vehicle's workshop orders, offered when a campaign or recall is marked done. */
  orders?: readonly NoticeOrderChoice[]
}) {
  const { t } = useTranslation('vehicles')
  const query = useVehicleNotices(vehicleId)
  const resolve = useResolveVehicleNotice(vehicleId)
  const role = useAuthSession().data?.activeRole
  const canManage = canManageVehicleNotices(role)
  const actionNavigation = useRecordActionNavigation()
  const notices = useMemo(() => query.data?.data ?? [], [query.data])
  const actions = useMemo(() => createVehicleNoticeActions(t), [t])
  const pageActions = createVehiclePageActions(t)

  const { ctx, dialog, setDialog, runResolve } = useNoticeResolution(resolve.mutateAsync)

  useActionParamOpen(
    ENTITY_ACTION_IDS.vehicleNoticeAdd,
    useCallback(() => {
      if (canManage) setDialog({ kind: 'edit', notice: null })
    }, [canManage, setDialog]),
  )
  useNoticeActionDispatch(notices, query.isSuccess, canManage, ctx, actions)

  return (
    <Card>
      <CardHeader className='flex-row items-start justify-between gap-2 space-y-0 max-sm:flex-col'>
        <CardTitle>{t('notices.title')}</CardTitle>
        <RegistryActionButton
          size='sm'
          action={pageActions.addNotice}
          record={{ id: vehicleId }}
          runContext={actionNavigation}
          role={role}
        />
      </CardHeader>
      <CardContent className='space-y-3'>
        <NoticeListState isError={query.isError} isEmpty={query.isSuccess && notices.length === 0} />
        <ul className='space-y-4'>
          {notices.map((notice) => (
            <NoticeRow key={notice.id} notice={notice} canManage={canManage} busy={resolve.isPending} ctx={ctx} />
          ))}
        </ul>
      </CardContent>
      <NoticeDialogs
        vehicleId={vehicleId}
        dialog={dialog}
        orders={orders}
        busy={resolve.isPending}
        onClose={() => setDialog(null)}
        onConfirmDone={(notice, orderId) => void runResolve(notice, 'DONE', orderId)}
      />
    </Card>
  )
}
