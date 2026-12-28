import { useEffect, useMemo } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { useVehicleStockDetail } from '@/api/vehicle-stock'
import { useActionAccess } from '@/features/actions/use-action-access'
import {
  createVehicleStockDetailActions,
  useStartVehicleStockPrep,
} from '@/features/actions/vehicle-stock-actions'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { VehiclePhotoPanel } from '@/features/vehicle-stock/photos/VehiclePhotoPanel'
import { ArrivalStatusPanel } from './arrival/ArrivalStatusPanel'
import { StockPrepHost } from './StockPrepDialog'
import { MoveSiteHost } from './MoveSiteDialog'
import { StockDetailsPanel, StockLedgerPanel } from './stock-detail-panels'
import { StockPrepPanel } from './StockPrepPanel'
import { TestDriveHost } from './test-drive/TestDriveDialog'
import { TestDrivePanel } from './test-drive/TestDrivePanel'
import { NovaStatusPanel } from './NovaStatusPanel'
import { CapabilityGate } from '@/components/CapabilityGate'
import { StockDetailActions, StockUnavailableHint } from './StockDetailActions'
import { StockKeyFigures, StockOriginPanel } from './stock-key-figures'
import { OpenSaleDrafts } from './open-sale-drafts'
import { SoldStockDetail } from './sold-stock-detail'
import { StockDetailHeader } from './stock-detail-header'

export default function VehicleStockDetail() {
  const { vehicleId = '' } = useParams()
  const navigate = useNavigate()
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()

  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const { data: vehicle, isLoading, error } = useVehicleStockDetail(vehicleId)
  const detailActions = useMemo(() => createVehicleStockDetailActions(t), [t])
  const startPrep = useStartVehicleStockPrep()

  const runContext = useMemo(
    () => ({ navigate, startPrep }),
    [navigate, startPrep],
  )

  // A refused or failed load is an error, not a loading state (ADR-0036 R2).
  if (error && !vehicle) {
    return (
      <div role="alert" className="p-8 text-center">
        {t('stockDetail.loadFailed')}
      </div>
    )
  }

  if (isLoading || !vehicle) {
    return <DetailSkeleton label={t('stockDetail.loading')} />
  }

  if (vehicle.sold_sale) {
    return (
      <SoldStockDetail
        vehicle={vehicle}
        sale={vehicle.sold_sale}
        back={detailActions.back}
        runContext={runContext}
      />
    )
  }

  return (
    <div className="space-y-6">
      <StockDetailHeader
        vehicle={vehicle}
        back={detailActions.back}
        runContext={runContext}
        status={vehicle.stock_status}
        actions={
          <StockDetailActions
            vehicle={vehicle}
            detailActions={detailActions}
            runContext={runContext}
            access={access}
          />
        }
      />

      <StockUnavailableHint vehicle={vehicle} detailActions={detailActions} />

      <OpenSaleDrafts vehicle={vehicle} />

      <StockPrepHost vehicle={vehicle} />
      <MoveSiteHost vehicle={vehicle} />

      <TestDriveHost vehicle={vehicle} />

      <VehicleNoticeBanner vehicleId={vehicleId} />

      <StockKeyFigures vehicle={vehicle} vehicleId={vehicleId} />

      <VehiclePhotoPanel vehicleId={vehicleId} entity="vehicle_stock" />

      <div className="grid gap-6 md:grid-cols-2">
        <StockDetailsPanel vehicle={vehicle} vehicleId={vehicleId} />
        <div className="min-w-0 space-y-6">
          <ArrivalStatusPanel vehicle={vehicle} />
          <StockPrepPanel vehicleId={vehicleId} />
          <TestDrivePanel vehicleId={vehicleId} />
          <StockOriginPanel purchases={vehicle.purchases} />
          <CapabilityGate capability="nova">
            <NovaStatusPanel vehicleId={vehicleId} />
          </CapabilityGate>
          <StockLedgerPanel vehicleId={vehicleId} vehicle={vehicle} />
        </div>
      </div>
    </div>
  )
}
