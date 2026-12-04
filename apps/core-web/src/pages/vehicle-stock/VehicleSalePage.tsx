import { useCallback, useEffect, useId, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Input } from '@/components/ui/input'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import {
  VehicleSaleTradeInSection,
  type VehicleSaleTradeInHandle,
} from '@/components/vehicle-stock/VehicleSaleTradeInSection'
import { useVehicleSale, useVehicleStockDetail } from '@/api/vehicle-stock'
import { CapabilityGate } from '@/components/CapabilityGate'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import type { Customer } from '@/api/types'
import { useActiveSessionRole } from '@/features/actions/use-active-session-role'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehicleSaleActions } from '@/features/actions/vehicle-stock-actions'
import { useVehicleSaleForm } from './useVehicleSaleForm'
import { useVehicleSaleAutosave } from './useVehicleSaleAutosave'
import { useVehicleSaleInvoicing } from './useVehicleSaleInvoicing'
import { useKaufvertragDownload } from './useKaufvertragDownload'
import { VehicleSaleActions, VehicleSaleTitle } from './VehicleSaleHeader'
import { VehicleSaleWarrantySection } from './VehicleSaleWarrantySection'
import {
  VehicleSaleNovaPreview,
  VehicleSaleTaxPreview,
  VehicleSaleTradeInSummary,
} from './VehicleSalePreviews'

/** The sale from the route (`new` until it is created) and the stock vehicle it sells. */
function useVehicleSaleRecord() {
  const { id = 'new' } = useParams()
  const [searchParams] = useSearchParams()
  const { data: existing } = useVehicleSale(id)
  const vehicleId = existing?.vehicle_id || (searchParams.get('vehicleId') ?? '')
  const { data: vehicle } = useVehicleStockDetail(vehicleId)
  return { id, existing, vehicleId, vehicle }
}

export default function VehicleSalePage() {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const navigate = useNavigate()
  const role = useActiveSessionRole()
  const canDownloadKaufvertrag = selectEffectiveCapabilities(useAuthSession()?.data)?.kaufvertragAt === true
  const { id, existing, vehicleId, vehicle } = useVehicleSaleRecord()
  const form = useVehicleSaleForm(existing, vehicleId)
  const invoicing = useVehicleSaleInvoicing()
  const isDraft = !existing || existing.status === 'DRAFT'
  const locked = !isDraft || invoicing.isFinalizing
  const draft = useVehicleSaleAutosave({
    routeSaleId: id,
    existing,
    facts: form.facts,
    enabled: !locked && form.hasRequiredFacts && form.garantie.valid,
  })
  const kaufvertrag = useKaufvertragDownload({ sale: existing, draft, form, isDraft })
  const tradeInRef = useRef<VehicleSaleTradeInHandle>(null)
  const buyerLabelId = useId()
  const saleActions = useMemo(() => createVehicleSaleActions(t), [t])
  const onDownload = useCallback(() => void kaufvertrag.downloadKaufvertragPdf(), [kaufvertrag])
  const onFinalize = useCallback(() => void invoicing.finalize(draft, tradeInRef), [draft, invoicing])
  const saleRecord = useMemo(
    () => ({
      id: draft.saleId,
      vehicleId,
      isDraft,
      isCancelled: existing?.status === 'CANCELLED',
      isFinalizing: invoicing.isFinalizing,
      isDownloading: kaufvertrag.isDownloadingKaufvertrag,
      isSaving: draft.saveStatus === 'saving',
    }),
    [
      draft.saleId,
      draft.saveStatus,
      existing?.status,
      invoicing.isFinalizing,
      isDraft,
      kaufvertrag.isDownloadingKaufvertrag,
      vehicleId,
    ],
  )
  const saleRunContext = useMemo(() => ({ navigate, onDownload, onFinalize }), [navigate, onDownload, onFinalize])
  const publishedActions = useMemo(() => {
    if (!draft.saleId) return []
    return [
      ...(canDownloadKaufvertrag ? [saleActions.downloadKaufvertrag] : []),
      saleActions.finalize,
    ]
  }, [canDownloadKaufvertrag, draft.saleId, saleActions.downloadKaufvertrag, saleActions.finalize])
  usePublishCurrentRecordActions(
    'vehicle_sale',
    saleRecord,
    publishedActions,
    saleRunContext,
    role,
    t('sale.title'),
  )

  const handleCustomerChange = (nextCustomer: Customer | null) => {
    if (invoicing.finalizingRef.current) return
    form.selectCustomer(nextCustomer)
  }

  return (
    <div className="space-y-6">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <VehicleSaleTitle vehicleId={vehicleId} vehicle={vehicle} sale={existing} />
        <VehicleSaleActions
          saleId={draft.saleId}
          saveStatus={draft.saveStatus}
          isDraft={isDraft}
          isCancelled={existing?.status === 'CANCELLED'}
          isFinalizing={invoicing.isFinalizing}
          isDownloading={kaufvertrag.isDownloadingKaufvertrag}
          onDownload={() => void kaufvertrag.downloadKaufvertragPdf()}
          onFinalize={() => void invoicing.finalize(draft, tradeInRef)}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-4">
          <div className="space-y-1 text-sm">
            <span id={buyerLabelId} className="text-muted-foreground">{t('sale.buyer')}</span>
            <CustomerSearch value={form.customer} onChange={handleCustomerChange} labelledBy={buyerLabelId} />
          </div>
          <VehicleSaleTradeInSection
            ref={tradeInRef}
            saleId={draft.saleId}
            salePrice={form.priceNumber}
            purchase={existing?.trade_in_purchase ?? null}
            editable={!locked}
          />
        </div>
        <div className="space-y-4">
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">{t('sale.salePriceGross')}</span>
            <Input
              disabled={locked}
              type="number"
              value={form.salePrice}
              onChange={(event) => form.setSalePrice(event.target.value)}
            />
          </label>
          <VehicleSaleWarrantySection
            form={form}
            sale={existing}
            vehicle={vehicle}
            locked={locked}
            shorteningSaveError={draft.shorteningSaveError}
            clearShorteningSaveError={() => draft.setShorteningSaveError(null)}
          />
          <CapabilityGate capability="nova">
            <VehicleSaleNovaPreview vehicle={vehicle} />
          </CapabilityGate>
        </div>
      </div>

      <VehicleSaleTaxPreview sale={existing} vehicle={vehicle} />
      <VehicleSaleTradeInSummary sale={existing} />
    </div>
  )
}
