import { useTranslation } from 'react-i18next'

import { useTyreSetsElsewhere } from '@/api/tyre-storage-elsewhere'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { NotFoundCard } from '@/pages/not-found/NotFoundCard'

import { TyreSetDetailLoadError } from './TyreSetDetailLoadError'
import { elsewhereSetLabel } from './tyre-set-elsewhere-label'

/**
 * A set the active site does not have (AUT-4189): at another site of the user it says where it lies, otherwise
 * that it does not exist. Neither answer offers a retry. A failed lookup answers neither, so it can be tried again.
 */
export function TyreSetNotFound({ id }: { id: string }) {
  const { t } = useTranslation(['inventory', 'enums'])
  // The lookup is desk work; asking without the right would only add a 403.
  const canLookElsewhere = can(useAccess(), 'tyre.set.read')
  const { data, isLoading, isError, refetch } = useTyreSetsElsewhere(canLookElsewhere ? { id } : null)
  if (isLoading) return <DetailSkeleton />
  if (isError) return <TyreSetDetailLoadError onRetry={() => void refetch()} />
  const [row] = data?.data ?? []

  return (
    <div className="flex justify-center py-8">
      <NotFoundCard
        title={row ? t('tyreStorage.notFound.otherSite', { site: row.siteName }) : t('tyreStorage.notFound.title')}
        description={row ? elsewhereSetLabel(row) : ''}
        backTo={APP_ROUTE_PATHS.tyreStorage}
        backLabel={t('tyreStorage.notFound.back')}
      />
    </div>
  )
}
