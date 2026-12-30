import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { useTyreSetsElsewhere } from '@/api/tyre-storage-elsewhere'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

import { elsewhereSetLabel } from './tyre-set-elsewhere-label'

/**
 * A set the active site does not have (AUT-4189): at another site of the user it says where it lies, otherwise
 * that it does not exist. Neither offers a retry, since asking again cannot change the answer.
 */
export function TyreSetNotFound({ id }: { id: string }) {
  const { t } = useTranslation(['inventory', 'enums'])
  // The lookup is desk work; asking without the right would only add a 403.
  const canLookElsewhere = can(useAccess(), 'tyre.set.read')
  const { data, isLoading } = useTyreSetsElsewhere(canLookElsewhere ? { id } : null)
  if (isLoading) return <DetailSkeleton />
  const [row] = data?.data ?? []

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">
        {row ? t('tyreStorage.notFound.otherSite', { site: row.siteName }) : t('tyreStorage.notFound.title')}
      </h1>
      {row ? <p className="break-words text-sm">{elsewhereSetLabel(row)}</p> : null}
      <Button variant="outline" asChild className="min-h-11">
        <Link to={APP_ROUTE_PATHS.tyreStorage}>{t('tyreStorage.notFound.back')}</Link>
      </Button>
    </div>
  )
}
