import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { onlineRequestHref } from '@/features/workshop/online-request-conflict'

type PlannerHeldBayAlertProps = {
  requestId: string
  /** The localized server message; it names the customer. */
  message: string
}

/** Shown in the create sheet when the bay is held by an online request; links to that request (AUT-1895). */
export function PlannerHeldBayAlert({ requestId, message }: PlannerHeldBayAlertProps) {
  const { t } = useTranslation('workshop')
  const ref = useRef<HTMLDivElement>(null)
  // The sheet scrolls on a phone and the submit button is pinned: bring the message into view.
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: 'center' })
  }, [requestId, message])

  return (
    <Alert ref={ref} variant="destructive" data-testid="planner-held-bay-alert">
      <AlertDescription className="space-y-1">
        <p>{message}</p>
        <Link to={onlineRequestHref(requestId)} className="inline-flex min-h-11 items-center font-medium underline md:min-h-0">
          {t('planner.onlineRequest.open')}
        </Link>
      </AlertDescription>
    </Alert>
  )
}
