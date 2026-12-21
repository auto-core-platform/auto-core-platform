import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type LeaveNotice, useMarkMyLeaveNoticeRead, useMyLeaveNotices } from '@/api/hr'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'

function noticeTitleKey(kind: LeaveNotice['kind']) {
  switch (kind) {
    case 'APPROVED':
      return 'leave.notices.approved' as const
    case 'REJECTED':
      return 'leave.notices.rejected' as const
    case 'UPDATED':
      return 'leave.notices.updated' as const
    case 'CANCELLED_BY_OFFICE':
    case 'CANCELLED_BY_EMPLOYEE':
      return 'leave.notices.cancelledByOffice' as const
  }
}

function MechanicLeaveNoticeCard({
  notice,
  isPending,
  onMarkRead,
}: {
  notice: LeaveNotice
  isPending: boolean
  onMarkRead: (id: string) => void
}) {
  const { t } = useTranslation('hr')
  const isNegative = notice.kind === 'REJECTED' || notice.kind === 'CANCELLED_BY_OFFICE'

  return (
    <Alert
      variant={isNegative ? 'destructive' : 'default'}
      data-testid={`mechanic-leave-notice-${notice.id}`}
      data-notice-kind={notice.kind}
    >
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <AlertTitle>{t(noticeTitleKey(notice.kind))}</AlertTitle>
          <AlertDescription className='space-y-0.5'>
            <p>
              {formatIsoDateOnly(notice.startOn)}–{formatIsoDateOnly(notice.endOn)}
            </p>
            {notice.reason ? <p>{t('leave.notices.reason', { reason: notice.reason })}</p> : null}
          </AlertDescription>
        </div>
        <div className='flex shrink-0 flex-wrap gap-2 max-sm:w-full'>
          <Button asChild variant='outline' className='min-h-11 max-sm:flex-1'>
            <Link to={MECHANIC_ROUTE_PATHS.leave}>{t('leave.notices.openMyLeave')}</Link>
          </Button>
          <Button
            variant={isNegative ? 'outline' : 'secondary'}
            className='min-h-11 max-sm:flex-1'
            disabled={isPending}
            data-action-id={ENTITY_ACTION_IDS.hrLeaveNoticeDismiss}
            onClick={() => onMarkRead(notice.id)}
          >
            {t('leave.notices.markRead')}
          </Button>
        </div>
      </div>
    </Alert>
  )
}

/** Unread leave decision/change/cancellation notices on the mechanic start page (AUT-3086). */
export function MechanicLeaveNoticesBanner() {
  const { t } = useTranslation('hr')
  const { status: bundleStatus } = useLazyNamespaceBundleReady(['hr'])
  const { data: notices = [] } = useMyLeaveNotices(bundleStatus === 'ready')
  const markRead = useMarkMyLeaveNoticeRead()

  if (bundleStatus !== 'ready' || notices.length === 0) {
    return null
  }

  const handleMarkRead = (id: string) => {
    markRead.mutate(id, {
      onError: (error) => {
        toast.error(getErrorMessage(error, t('leave.notices.markReadFailed')))
      },
    })
  }

  return (
    <section
      aria-label={t('leave.notices.sectionAria')}
      className='space-y-2'
      data-testid='mechanic-leave-notices'
    >
      {notices.map((notice) => (
        <MechanicLeaveNoticeCard
          key={notice.id}
          notice={notice}
          isPending={markRead.isPending}
          onMarkRead={handleMarkRead}
        />
      ))}
    </section>
  )
}
