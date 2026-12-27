import { useCallback, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Bell, CalendarDays, RefreshCw, ScanLine } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { mechanicTaskDetailQueryOptions, useMechanicQueue } from '@/api/mechanic'
import { useHrMeClock, usePunchClock } from '@/api/hr'
import type { PunchClockPayload } from '@/api/hr'
import { usePunchConfirmation } from '@/components/hr/usePunchConfirmation'
import { getPunchErrorMessage } from '@/components/hr/punch-error'
import { MECHANIC_ROUTE_PATHS } from '@/lib/app-route-paths'
import { scheduleDetailPrefetch } from '@/lib/intent-prefetch'
import { MechanicNotificationsSheet } from './MechanicNotificationsSheet'
import { filterMechanicQueue, getMechanicQueueView } from './mechanic-queue-view'
import { MechanicQueuePunch, MechanicQueuePunchChip } from './MechanicQueuePunch'
import { MechanicQueueStatus } from './MechanicQueueStatus'
import { MechanicQueueDaySections } from './MechanicQueueDaySections'
import { useClockErrorToast } from './useClockErrorToast'
import { MechanicLeaveNoticesBanner } from '@/components/hr/MechanicLeaveNoticesBanner'
import { OwnAttendanceChanges } from '@/components/hr/AttendanceChange'
import { openTyreLabelScanner } from '@/features/tyre-qr/tyre-label-scan-store'
import { useTyreQrScanEnabled } from '@/features/tyre-qr/use-tyre-qr-scan-enabled'

export default function MechanicQueuePage() {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const { data: queueResponse, isLoading, error: queueError, refetch } = useMechanicQueue()
  const { data: clockResponse, error: clockError } = useHrMeClock()
  const { mutate: punchClock, isPending: isPunchPending } = usePunchClock()
  const [search, setSearch] = useState('')
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const scanEnabled = useTyreQrScanEnabled()

  const confirmPunch = usePunchConfirmation(clockResponse?.timezone)

  useClockErrorToast(clockError)

  const handlePunch = (type: PunchClockPayload['type']) => {
    punchClock(
      { type },
      {
        onSuccess: (response) => confirmPunch(response),
        onError: (error) => {
          toast.error(getPunchErrorMessage(error, t('mechanic.queue.punchError')))
        },
      },
    )
  }

  const items = useMemo(
    () => filterMechanicQueue(queueResponse?.data ?? [], search),
    [queueResponse, search],
  )

  const prefetchTaskDetail = useCallback(
    (taskId: string) => {
      scheduleDetailPrefetch(queryClient, mechanicTaskDetailQueryOptions(taskId))
    },
    [queryClient],
  )

  const hasSearch = search.trim().length > 0
  const view = getMechanicQueueView({
    isLoading,
    queueError,
    itemCount: items.length,
    hasSearch,
  })

  return (
    <div className="mx-auto w-full max-w-5xl space-y-2 p-3 sm:space-y-6 sm:p-6">
      <div className="flex items-center justify-between gap-2 sm:flex-wrap sm:gap-x-3 sm:gap-y-2">
        <div className="min-w-0 flex-1 sm:basis-56">
          <h1 className="break-words text-base font-semibold tracking-tight sm:text-2xl">{t('mechanic.queue.title')}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:shrink sm:flex-wrap sm:justify-end sm:gap-2">
          <MechanicQueuePunch
            clockResponse={clockResponse}
            clockError={clockError}
            isPunchPending={isPunchPending}
            onPunch={handlePunch}
          />
          {scanEnabled ? (
            <Button
              variant="outline"
              className="min-h-11 min-w-11 gap-2 max-sm:w-11 max-sm:px-0"
              data-action-id="workshop.scanTyreLabel"
              onClick={() => openTyreLabelScanner()}
            >
              <ScanLine className="h-4 w-4" aria-hidden="true" />
              <span className="max-sm:sr-only">{t('mechanic.queue.scanLabel')}</span>
            </Button>
          ) : null}
          <Button asChild variant="outline" className="min-h-11 min-w-11 gap-2 max-sm:w-11 max-sm:px-0">
            <Link to={MECHANIC_ROUTE_PATHS.leave} data-testid="mechanic-leave-link">
              <CalendarDays className="h-4 w-4" aria-hidden="true" />
              <span className="max-sm:sr-only">{t('mechanic.queue.leaveLink')}</span>
            </Link>
          </Button>
          <Button
            variant="outline"
            className="min-h-11 min-w-11 max-sm:w-11 max-sm:px-0"
            onClick={() => setNotificationsOpen(true)}
            aria-label={t('mechanic.queue.notifications')}
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            variant="outline"
            className="min-h-11 min-w-11 max-sm:w-11 max-sm:px-0"
            onClick={() => void refetch()}
            aria-label={t('mechanic.queue.refreshAria')}
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <MechanicQueuePunchChip clockResponse={clockResponse} clockError={clockError} />
      <MechanicLeaveNoticesBanner />

      <Input
        type="search"
        className="min-h-11"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('mechanic.queue.searchPlaceholder')}
        aria-label={t('mechanic.queue.searchAria')}
      />

      <MechanicQueueStatus
        view={view}
        queueError={queueError}
        items={items}
        onRetry={() => void refetch()}
        onPrefetch={prefetchTaskDetail}
        timeZone={clockResponse?.timezone}
        hasPlanned={Boolean(queueResponse?.planned?.length)}
      />
      <MechanicQueueDaySections response={queueResponse} timeZone={clockResponse?.timezone} />
      <OwnAttendanceChanges changes={clockResponse?.ownChanges} timezone={clockResponse?.timezone} />
      {notificationsOpen ? (
        <MechanicNotificationsSheet onClose={() => setNotificationsOpen(false)} />
      ) : null}
    </div>
  )
}
