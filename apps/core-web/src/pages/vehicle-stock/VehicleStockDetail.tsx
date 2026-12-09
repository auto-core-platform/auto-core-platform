import { useEffect, useMemo } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/layout/PageHeader'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { StatusBadge } from '@/components/status/StatusBadge'
import { useVehicleStockDetail } from '@/api/vehicle-stock'
import { executeEntityAction } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import {
  createVehicleStockDetailActions,
  useStartVehicleStockPrep,
} from '@/features/actions/vehicle-stock-actions'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { StockPrepHost } from './StockPrepDialog'
import { StockDetailsPanel, StockLedgerPanel } from './stock-detail-panels'
import { StockKeyFigures, StockOriginPanel } from './stock-key-figures'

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

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        leading={
          <Button
            variant="ghost"
            size="icon"
            className="max-sm:min-h-11 max-sm:min-w-11"
            aria-label={t('stockDetail.backAria')}
            data-action-id={detailActions.back.id}
            onClick={() => executeEntityAction(detailActions.back, vehicle, runContext)}
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
        }
        title={`${vehicle.year} ${vehicle.make} ${vehicle.model}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {/* text-base keeps the VIN at its former size; PageHeader descriptions default to text-sm. */}
            <span className="text-base">{vehicle.vin || t('stockDetail.noVin')}</span>
            {vehicle.stock_status ? <StatusBadge status={vehicle.stock_status} /> : null}
          </span>
        }
        actions={
          <>
            <RegistryActionButton
              action={detailActions.listing}
              record={vehicle}
              runContext={runContext}
              access={access}
              variant="outline"
              showIcon={false}
              className="max-sm:min-h-11"
            />
            <RegistryActionButton
              action={detailActions.stockPrep}
              record={vehicle}
              runContext={runContext}
              access={access}
              variant="outline"
              showIcon={false}
              whenUnavailable="disable"
              className="max-sm:min-h-11"
            />
            <RegistryActionButton
              action={detailActions.sell}
              record={vehicle}
              runContext={runContext}
              access={access}
              variant="default"
              showIcon={false}
              whenUnavailable="disable"
              className="max-sm:min-h-11"
            />
          </>
        }
      />

      <StockPrepHost vehicle={vehicle} />

      <VehicleNoticeBanner vehicleId={vehicleId} />

      <StockKeyFigures vehicle={vehicle} vehicleId={vehicleId} />

      <div className="grid gap-6 md:grid-cols-2">
        <StockDetailsPanel vehicle={vehicle} vehicleId={vehicleId} />
        <div className="space-y-6">
          <StockOriginPanel purchases={vehicle.purchases} />
          <StockLedgerPanel vehicleId={vehicleId} vehicle={vehicle} />
        </div>
      </div>
    </div>
  )
}
