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
import { DocumentRow, ROW_ACTION } from '@/components/document/DocumentRows'
import { Button } from '@/components/ui/button'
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
  /** A closed order only shows what is known. */
  readOnly?: boolean
  onIdentityResolved?: (vehicle: Vehicle) => void
}

/** Vehicle and catalog settings are requested only when the member may read them (AUT-2406). */
function usePermittedIdentityData(vehicleId: string) {
  const access = useAccess()
  const { data: vehicle, isLoading: isVehicleLoading } = useVehicle(vehicleId, { enabled: canReadVehicle(access) })
  const { data: catalogSettings } = useCatalogProviderSettings({ enabled: canReadCatalogProviderSettings(access) })
  return { vehicle, isVehicleLoading, catalogSettings }
}

/** What is known about the manufacturer data; keys and their day only once there are some. */
function IdentityInfo({ vehicle, concern }: { vehicle: Vehicle; concern: string | null }) {
  const { t } = useTranslation('workshop')
  const state = getVehicleIdentityDisplayState(vehicle)
  if (state === 'unresolvable') return <span data-testid='vehicle-identity-vin-unresolvable'>{t('vehicleIdentity.vinNot17')}</span>
  if (state === 'no-vin') return <span className='text-warning' data-testid='vehicle-identity-vin-missing'>{t('vehicleIdentity.vinRequired')}</span>
  if (!vehicle.identity_resolved_at) return <>{t('vehicleIdentity.notResolvedYet')}</>
  const keys = Object.keys(vehicle.identity_keys ?? {}).length > 0 ? formatIdentityKeys(vehicle.identity_keys) : null
  const day = t('vehicleIdentity.resolvedAt', { date: formatDateTime(vehicle.identity_resolved_at) })
  return (
    <>
      {state === 'stale' ? <span className='text-warning'>{t('vehicleIdentity.staleBadge')} · </span> : null}
      {[concern, keys, day].filter(Boolean).join(' · ')}
    </>
  )
}

export function VehicleIdentityBanner({
  vehicleId,
  readOnly = false,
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

  if (!available || isVehicleLoading || !vehicle) return null
  if (readOnly && !vehicle.identity_resolved_at) return null

  const stale = getVehicleIdentityDisplayState(vehicle) === 'stale'
  return (
    <>
      <DocumentRow
        title={t('vehicleIdentity.title')}
        info={<IdentityInfo vehicle={vehicle} concern={oemConcern ? getOemConcernLabel(oemConcern.code) : null} />}
        testId='vehicle-identity-banner'
        action={
          !readOnly && canResolveVehicleIdentity(vehicle) ? (
            <Button
              type='button'
              variant='outline'
              size='sm'
              className={ROW_ACTION}
              aria-label={stale ? t('vehicleIdentity.reResolve') : t('vehicleIdentity.reResolveShort')}
              aria-busy={isResolving}
              onClick={() => void handleResolveIdentity()}
              disabled={isResolving}
              data-testid='resolve-vehicle-identity-button'
            >
              {t('vehicleIdentity.resolve')}
            </Button>
          ) : null
        }
      />
      <VehicleDataDifferencesDialog {...resolveIdentity.comparisonProps} />
    </>
  )
}
