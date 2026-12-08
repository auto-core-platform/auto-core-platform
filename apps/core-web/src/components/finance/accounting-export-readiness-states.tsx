import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorStatus } from '@/lib/error-utils'

type LegalEntitiesStateProps = {
  error: unknown
  onRetry: () => void
}

/** Shown instead of the filters when the legal entities of the tenant cannot be loaded or do not exist. */
export function LegalEntitiesLoadError({ error, onRetry }: LegalEntitiesStateProps) {
  const { t } = useTranslation('finance')

  if (getErrorStatus(error) === 403) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t('accountingExportReadiness.noAccessTitle')}</EmptyTitle>
          <EmptyDescription>{t('accountingExportReadiness.noAccessDescription')}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <Alert variant="destructive" className="mb-6">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>{t('accountingExportReadiness.legalEntitiesLoadFailed')}</span>
        <Button type="button" variant="outline" className="min-h-11" onClick={onRetry}>
          {t('actions.retry', { ns: 'common' })}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

export function NoLegalEntities({ loading }: { loading: boolean }) {
  const { t } = useTranslation('finance')
  if (loading) return null
  return (
    <Empty>
      <EmptyDescription>{t('accountingExportReadiness.noLegalEntities')}</EmptyDescription>
      <EmptyContent>
        <Button variant="outline" className="min-h-11" asChild>
          <Link to={`${APP_ROUTE_PATHS.settings}/finance?subtab=legal-entities`}>
            {t('accountingExportReadiness.openLegalEntitySettings')}
          </Link>
        </Button>
      </EmptyContent>
    </Empty>
  )
}
