import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

type Props = {
  onExit: () => void
  onBack?: () => void
  onNext?: () => void
  nextDisabled: boolean
  /** Set only on the review step of an open check-in. */
  onComplete?: () => void
  completeDisabled: boolean
  completePending: boolean
  /** Visible reason a primary action is disabled, shown directly under the buttons. */
  reason: string | null
}

export function CheckInFooter({
  onExit,
  onBack,
  onNext,
  nextDisabled,
  onComplete,
  completeDisabled,
  completePending,
  reason,
}: Props) {
  const { t } = useTranslation('workshop')
  return (
    <footer className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
      <Button type="button" variant="outline" className="min-h-11" onClick={onExit}>
        {t('checkIn.actions.exit')}
      </Button>
      <div className="flex flex-col items-end gap-2">
        <div className="flex flex-wrap justify-end gap-2">
          {onBack && (
            <Button type="button" variant="outline" className="min-h-11" onClick={onBack}>
              {t('checkIn.actions.back')}
            </Button>
          )}
          {onNext && (
            <Button
              type="button"
              className="min-h-11"
              data-testid="check-in-next"
              disabled={nextDisabled}
              aria-describedby={reason ? 'check-in-footer-reason' : undefined}
              onClick={onNext}
            >
              {t('checkIn.actions.next')}
            </Button>
          )}
          {onComplete && (
            <Button
              type="button"
              className="min-h-11"
              data-testid="check-in-complete"
              disabled={completeDisabled}
              aria-describedby={reason ? 'check-in-footer-reason' : undefined}
              onClick={onComplete}
            >
              {completePending ? t('checkIn.complete.pending') : t('checkIn.complete.action')}
            </Button>
          )}
        </div>
        {reason && (
          <p
            id="check-in-footer-reason"
            className="text-right text-sm text-destructive"
            data-testid="check-in-footer-reason"
          >
            {reason}
          </p>
        )}
      </div>
    </footer>
  )
}
