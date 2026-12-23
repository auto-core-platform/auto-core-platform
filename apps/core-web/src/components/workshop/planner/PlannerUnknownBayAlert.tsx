import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

/** Says why the bay field is empty when the link's bay is not one of the active site (AUT-3823). */
export function PlannerUnknownBayAlert() {
  const { t } = useTranslation('workshop')
  const activeSiteId = useAuthSession().data?.activeSiteId
  const site = useMySites().data?.find((row) => row.id === activeSiteId)?.name
  return (
    <Alert data-testid="planner-unknown-bay">
      <AlertTitle>{t('planner.createSheet.unknownBayTitle')}</AlertTitle>
      <AlertDescription>
        {site
          ? t('planner.createSheet.unknownBayDescription', { site })
          : t('planner.createSheet.unknownBayDescriptionNoSite')}
      </AlertDescription>
    </Alert>
  )
}
