import { Loader2, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { getErrorMessage } from '@/lib/error-utils'
import { useAccess } from '@/access/use-access'
import { canReadCatalogProviderSettings, canReadVehicle } from '@/features/actions/action-role-predicates'
import { useCatalogProviderSettings } from '@/api/useCatalogProviderSettings'
import { useVehicle } from '@/api/vehicles'
import { useVehicleDataLookup, useVehicleLookupAvailable } from '@/components/vehicles/use-vehicle-data-lookup'
import { VehicleDataDifferencesDialog } from '@/components/vehicles/VehicleDataDifferencesDialog'
import type { Vehicle } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  canResolveVehicleIdentity,
  findOemConcernForMakeBrandId,
  formatIdentityKeys,
  getOemConcernLabel,
  getVehicleIdentityDisplayState,
} from '@/features/workshop/catalog-source-copy'
import { formatDateTime } from '@/lib/format'

export interface VehicleIdentityBannerProps {
  vehicleId: string
  onIdentityResolved?: (vehicle: Vehicle) => void
}

/** Vehicle and catalog settings are requested only when the member may read them (AUT-2406). */
function usePermittedIdentityData(vehicleId: string) {
  const access = useAccess()
  const { data: vehicle, isLoading: isVehicleLoading } = useVehicle(vehicleId, { enabled: canReadVehicle(access) })
  const { data: catalogSettings } = useCatalogProviderSettings({ enabled: canReadCatalogProviderSettings(access) })
  return { vehicle, isVehicleLoading, catalogSettings }
}

/** Only the stale state is a hint; a current resolution shows no text (AUT-2627). */
function IdentityStateBadge({ stale }: { stale: boolean }) {
  const { t } = useTranslation('workshop')
  if (!stale) return null
  return <Badge variant='destructive'>{t('vehicleIdentity.staleBadge')}</Badge>
}

function IdentityDetailLine({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation('workshop')
  const state = getVehicleIdentityDisplayState(vehicle)
  if (state === 'unresolvable') {
    return (
      <p className='text-xs text-muted-foreground' data-testid='vehicle-identity-vin-unresolvable'>
        {t('vehicleIdentity.vinNot17')}
      </p>
    )
  }
  if (state === 'no-vin') {
    return (
      <p className='text-xs text-warning' data-testid='vehicle-identity-vin-missing'>
        {t('vehicleIdentity.vinRequired')}
      </p>
    )
  }
  return (
    <p className='flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground break-words'>
      <span>{t('vehicleIdentity.keys', { keys: formatIdentityKeys(vehicle.identity_keys) })}</span>
      {vehicle.identity_resolved_at && (
        <span>· {t('vehicleIdentity.resolvedAt', { date: formatDateTime(vehicle.identity_resolved_at) })}</span>
      )}
    </p>
  )
}

export function VehicleIdentityBanner({
  vehicleId,
  onIdentityResolved,
}: VehicleIdentityBannerProps) {
  const { t } = useTranslation('workshop')
  const { vehicle, isVehicleLoading, catalogSettings } = usePermittedIdentityData(vehicleId)
  const resolveIdentity = useVehicleDataLookup()
  const available = useVehicleLookupAvailable()

  const oemConcern = findOemConcernForMakeBrandId(
    vehicle?.make_brand_id,
    catalogSettings?.oemConcerns,
  )
  const isResolving = resolveIdentity.isPending

  async function handleResolveIdentity() {
    if (!vehicleId) return
    try {
      const resolvedVehicle = await resolveIdentity.lookUp(vehicleId)
      toast.success(t('vehicleIdentity.resolvedToast'))
      onIdentityResolved?.(resolvedVehicle)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('vehicleIdentity.resolveFailed')))
    }
  }

  if (!available) {
    return null
  }

  if (isVehicleLoading) {
    return (
      <div role='status' aria-busy='true' className='space-y-2'>
        <span className='sr-only'>{t('vehicleIdentity.loading')}</span>
        <Skeleton className='h-5 w-1/3' />
        <Skeleton className='h-4 w-1/2' />
      </div>
    )
  }

  if (!vehicle) {
    return null
  }

  const identityStale = getVehicleIdentityDisplayState(vehicle) === 'stale'

  return (
    <div
      className='rounded-lg border bg-muted/30 px-3 py-2.5'
      data-testid='vehicle-identity-banner'
    >
      <div className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
        <div className='space-y-2 min-w-0'>
          <div className='flex flex-wrap items-center gap-2'>
            <span className='text-sm font-medium'>{t('vehicleIdentity.title')}</span>
            <IdentityStateBadge stale={identityStale} />
            {oemConcern && (
              <Badge variant='outline'>
                {t('vehicleIdentity.oemBadge', { label: getOemConcernLabel(oemConcern.code) })}
              </Badge>
            )}
            {vehicle.make_brand_id != null && (
              <Badge variant='outline'>{vehicle.make}</Badge>
            )}
          </div>
          <IdentityDetailLine vehicle={vehicle} />
        </div>

        {canResolveVehicleIdentity(vehicle) && (
          <Button
            type='button'
            variant={identityStale ? 'default' : 'outline'}
            size='sm'
            className='shrink-0'
            onClick={() => void handleResolveIdentity()}
            disabled={isResolving}
            data-testid='resolve-vehicle-identity-button'
          >
            {isResolving ? (
              <Loader2 className='mr-2 h-4 w-4 animate-spin' />
            ) : (
              <RefreshCw className='mr-2 h-4 w-4' />
            )}
            {identityStale ? t('vehicleIdentity.reResolve') : t('vehicleIdentity.reResolveShort')}
          </Button>
        )}
      </div>
      <VehicleDataDifferencesDialog {...resolveIdentity.comparisonProps} />
    </div>
  )
}
