import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuthSession } from '@/api/auth-session'
import { useResolveVehicleNotice, useVehicleNotices, type VehicleNotice } from '@/api/vehicle-notices'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { createVehicleNoticeActions, type VehicleNoticeActionContext } from '@/features/actions/vehicle-notice-actions'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { translateEnum } from '@/lib/i18n/enum-labels'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime, formatIsoDateOnly } from '@/lib/format'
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
        onClick={() => void actions.dismiss.run(notice, ctx)}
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

/** Notices panel of the vehicle detail: open notices first, create/edit remarks and warnings, close campaigns. */
export function VehicleNoticesSection({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('vehicles')
  const query = useVehicleNotices(vehicleId)
  const resolve = useResolveVehicleNotice(vehicleId)
  const canManage = canManageVehicleNotices(useAuthSession().data?.activeRole)
  const [dialog, setDialog] = useState<{ notice: VehicleNotice | null } | null>(null)
  const notices = query.data?.data ?? []
  const actions = createVehicleNoticeActions(t)

  const onResolve = async (notice: VehicleNotice, status: 'DONE' | 'DISMISSED') => {
    try {
      await resolve.mutateAsync({ id: notice.id, data: { status } })
      toast.success(t('notices.resolved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('notices.resolveFailed')))
    }
  }

  const ctx: VehicleNoticeActionContext = {
    onAdd: () => setDialog({ notice: null }),
    onEdit: (target) => setDialog({ notice: target }),
    onResolve: (target, status) => void onResolve(target, status),
  }

  return (
    <Card>
      <CardHeader className='flex-row items-start justify-between gap-2 space-y-0 max-sm:flex-col'>
        <CardTitle>{t('notices.title')}</CardTitle>
        {canManage ? (
          <Button size='sm' data-action-id={actions.add.id} onClick={() => void actions.add.run(null, ctx)}>
            {t('notices.add')}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className='space-y-3'>
        {query.isError ? (
          <p role='alert' className='text-sm text-destructive'>
            {t('notices.loadFailed')}
          </p>
        ) : null}
        {query.isSuccess && notices.length === 0 ? (
          <p className='text-sm text-muted-foreground'>{t('notices.empty')}</p>
        ) : null}
        <ul className='space-y-4'>
          {notices.map((notice) => (
            <NoticeRow key={notice.id} notice={notice} canManage={canManage} busy={resolve.isPending} ctx={ctx} />
          ))}
        </ul>
      </CardContent>
      <VehicleNoticeDialog
        vehicleId={vehicleId}
        notice={dialog?.notice ?? null}
        open={dialog !== null}
        onOpenChange={(next) => {
          if (!next) setDialog(null)
        }}
      />
    </Card>
  )
}
