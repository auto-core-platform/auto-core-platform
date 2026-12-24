import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useApproveBookingRetention, useBookingRetentionStatus } from '@/api/online-booking'
import { getErrorMessage } from '@/lib/error-utils'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { cn } from '@/lib/utils'
import { SettingsLoadFailedState } from './settings-tab-shared'

/** AUT-3782: shown until the first deletion of old booking requests is approved; before that the job only counts. */
export function BookingRetentionCard({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation(['settings', 'common'])
  const { data: status, isError, refetch } = useBookingRetentionStatus()
  const approve = useApproveBookingRetention()
  const [confirmOpen, setConfirmOpen] = React.useState(false)

  if (isError && !status) {
    return (
      <SettingsLoadFailedState
        message={t('settings:onlineBooking.retention.loadFailed')}
        onRetry={() => void refetch()}
      />
    )
  }
  if (!status || status.approvedAt) return null

  const counts = t('settings:onlineBooking.retention.due', {
    toDelete: status.toDelete,
    toAnonymize: status.toAnonymize,
  })
  const hint = t('settings:onlineBooking.retention.info', {
    unverified: status.unverifiedDays,
    decided: status.decidedDays,
  })
  const confirm = async () => {
    setConfirmOpen(false)
    try {
      await approve.mutateAsync()
      toast.success(t('settings:onlineBooking.retention.approved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('settings:onlineBooking.retention.approveFailed')))
    }
  }

  return (
    <section className="space-y-2" data-testid="online-booking-retention">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-semibold">{t('settings:onlineBooking.retention.title')}</h3>
        <InfoHint label={t('settings:onlineBooking.retention.infoLabel')}>{hint}</InfoHint>
      </div>
      <p className="text-sm" data-testid="online-booking-retention-due">
        {counts}
      </p>
      {canManage ? (
        <Button
          type="button"
          variant="outline"
          className="max-sm:min-h-11"
          disabled={approve.isPending}
          onClick={() => setConfirmOpen(true)}
        >
          {t('settings:onlineBooking.retention.approve')}
        </Button>
      ) : null}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent data-testid="online-booking-retention-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings:onlineBooking.retention.confirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {counts}. {t('settings:onlineBooking.retention.confirmBody')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="max-sm:min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className={cn('max-sm:min-h-11', buttonVariants({ variant: 'destructive' }))}
              onClick={() => void confirm()}
            >
              {t('settings:onlineBooking.retention.approve')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
