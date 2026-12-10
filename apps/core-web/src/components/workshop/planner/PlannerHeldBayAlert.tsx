import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { onlineRequestHref } from '@/features/workshop/online-request-conflict'

/** Shown in the create sheet when the bay is held by an online request; links to that request (AUT-1895). */
export function PlannerHeldBayAlert({ requestId }: { requestId: string }) {
  const { t } = useTranslation('workshop')
  return (
    <Alert variant="destructive" data-testid="planner-held-bay-alert">
      <AlertTitle>{t('planner.onlineRequest.heldTitle')}</AlertTitle>
      <AlertDescription>
        <Link to={onlineRequestHref(requestId)} className="inline-flex min-h-11 items-center font-medium underline md:min-h-0">
          {t('planner.onlineRequest.open')}
        </Link>
      </AlertDescription>
    </Alert>
  )
}
