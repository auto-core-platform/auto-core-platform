import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { canReadCatalogProviderSettings, canReadVehicle } from '@/features/actions/action-role-predicates'
import { useCatalogProviderSettings } from '@/api/useCatalogProviderSettings'
import { useVehicle } from '@/api/vehicles'
import { useVehicleDataLookup, useVehicleLookupAvailable } from '@/components/vehicles/use-vehicle-data-lookup'
import type { WorkshopOrder } from '@/api/types'
import {
  createEmptyCatalogSearchSession,
  findOemConcernForMakeBrandId,
  canResolveVehicleIdentity,
  isVehicleIdentityStale,
  type CatalogSearchSession,
  type CatalogSourceMetadata,
} from '@/features/workshop/catalog-source-copy'
import { getErrorMessage } from '@/lib/error-utils'

/** Fitment search of one task: the open modal's props, the catalog source banner state and the OEM concern of the vehicle. */
export function useWorkshopFitmentSearch(order: WorkshopOrder) {
  const { t } = useTranslation('workshop')
  const resolveIdentity = useVehicleDataLookup()
  const lookupAvailable = useVehicleLookupAvailable()
  const access = useAccess()
  const { data: vehicleIdentity } = useVehicle(order.vehicle.id, { enabled: canReadVehicle(access) })
  const { data: catalogProviderSettings } = useCatalogProviderSettings({
    enabled: canReadCatalogProviderSettings(access),
  })
  const [catalogSearchSession, setCatalogSearchSession] =
    useState<CatalogSearchSession>(createEmptyCatalogSearchSession)
  const [fitmentSearchTaskId, setFitmentSearchTaskId] = useState<string | null>(null)

  const oemConcern = findOemConcernForMakeBrandId(
    vehicleIdentity?.make_brand_id,
    catalogProviderSettings?.oemConcerns,
  )
  const oemConcernCode = oemConcern?.code ?? null

  // Stable identity: the modal's search effect depends on it, so a new function per render would re-run the search in a loop.
  const handleCatalogSearchSessionUpdate = useCallback((metadata: CatalogSourceMetadata) => {
    setCatalogSearchSession((previous) => ({
      ...previous,
      [metadata.concern === 'PARTS' ? 'parts' : 'labor']: metadata,
    }))
  }, [])

  const handleRequestResolveIdentity = () => {
    setFitmentSearchTaskId(null)
    const vehicleId = order.vehicle.id
    if (!vehicleId) return
    void resolveIdentity
      .lookUp(vehicleId)
      .then(() => {
        toast.success(t('orderDetail.toast.vehicleIdentityResolved'))
      })
      .catch((error: unknown) => {
        toast.error(
          getErrorMessage(error, t('orderDetail.toast.vehicleIdentityResolveFailed')),
        )
      })
  }

  const modalProps = fitmentSearchTaskId
    ? {
        open: true,
        onOpenChange: (open: boolean) => {
          if (!open) setFitmentSearchTaskId(null)
        },
        workshopOrderId: order.id,
        taskId: fitmentSearchTaskId,
        oemConcernCode,
        isIdentityStale: isVehicleIdentityStale(vehicleIdentity),
        canResolveIdentity: !vehicleIdentity || canResolveVehicleIdentity(vehicleIdentity),
        lookupAvailable,
        onSearchSessionUpdate: handleCatalogSearchSessionUpdate,
        onRequestResolveIdentity: handleRequestResolveIdentity,
      }
    : null

  return {
    catalogSearchSession,
    oemConcernCode,
    openFitmentSearch: setFitmentSearchTaskId,
    modalProps,
    comparisonProps: resolveIdentity.comparisonProps,
  }
}
