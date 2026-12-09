import { useEffect, useMemo } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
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
  isVehicleStockSellable,
  STOCK_PREP_PARAM,
  useStartVehicleStockPrep,
} from '@/features/actions/vehicle-stock-actions'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { StockPrepDialog } from './StockPrepDialog'
import { StockDetailsPanel, StockLedgerPanel } from './stock-detail-panels'

export default function VehicleStockDetail() {
  const { vehicleId = '' } = useParams()
  const navigate = useNavigate()
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const [searchParams, setSearchParams] = useSearchParams()
  const prepOpen = searchParams.has(STOCK_PREP_PARAM)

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

      {isVehicleStockSellable(vehicle) ? (
        <StockPrepDialog
          vehicle={vehicle}
          open={prepOpen}
          onOpenChange={(open) => {
            if (open) return
            const next = new URLSearchParams(searchParams)
            next.delete(STOCK_PREP_PARAM)
            setSearchParams(next, { replace: true })
          }}
        />
      ) : null}

      <VehicleNoticeBanner vehicleId={vehicleId} />

      <div className="grid gap-6 md:grid-cols-2">
        <StockDetailsPanel vehicle={vehicle} vehicleId={vehicleId} />
        <StockLedgerPanel entries={vehicle.ledger_entries} />
      </div>
    </div>
  )
}
