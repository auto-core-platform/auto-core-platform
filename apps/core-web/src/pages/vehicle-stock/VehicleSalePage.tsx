import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useParams, useSearchParams } from 'react-router-dom'
import { useGuardedNavigate } from '@/hooks/useGuardedNavigate'
import { VehicleSaleLeaveGuard } from './VehicleSaleLeaveGuard'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import {
  VehicleSaleTradeInSection,
  type TradeInSummary,
  type VehicleSaleTradeInHandle,
} from '@/components/vehicle-stock/VehicleSaleTradeInSection'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { useVehicleNotices } from '@/api/vehicle-notices'
import { selectOpenRecalls } from '@/pages/vehicles/vehicle-notice-model'
import { useVehicleSale, type VehicleSale } from '@/api/vehicle-stock'
import { CapabilityGate } from '@/components/CapabilityGate'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import type { Customer } from '@/api/types'
import { useSaleVehicle } from './sale-vehicle'
import { useActionAccess } from '@/features/actions/use-action-access'
import { VehicleSaleDownPayments } from '@/components/vehicle-stock/VehicleSaleDownPayments'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehicleSaleActions } from '@/features/actions/vehicle-stock-actions'
import { SellerSelect } from './SellerSelect'
import { VehicleSaleReservedHint } from './reserved-customer'
import { useVehicleSaleForm } from './useVehicleSaleForm'
import { useVehicleSaleAutosave, type VehicleSaleDraft } from './useVehicleSaleAutosave'
import type { VehicleSaleDraftFacts } from './vehicle-sale-draft'
import { useVehicleSaleInvoicing } from './useVehicleSaleInvoicing'
import { useKaufvertragDownload } from './useKaufvertragDownload'
import { VehicleSaleTradeInValue } from '@/components/vehicle-stock/trade-in-value/VehicleSaleTradeInValue'
import { BuyerBlockNotice } from './buyer-block'
import { VehicleSaleLoanNotice, selectSaleLoan } from './sale-loan'
import { confirmedVehicleSale } from './vehicle-sale-confirm'
import { tradeInCredit } from '@/lib/vehicle-sale-trade-in'
import { PurchaseLoanSection } from '@/components/vehicle-stock/loan/VehicleLoanSection'
import { useVehicleSaleConfirmSummary } from './useVehicleSaleConfirmSummary'
import { HandOverSection } from '@/pages/vehicles/HandOverSection'
import { useHandOver } from '@/pages/vehicles/use-hand-over'
import { saleTax } from './sale-tax'
import { saleTotal } from './vehicle-sale-lines'
import { VehicleSaleLines } from './VehicleSaleLines'
import { VehicleSaleTaxControls } from './VehicleSaleTaxControls'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { saleDeposit } from './sale-deposit'
import { VehicleSalePriceNotes } from './VehicleSalePriceInsight'
import { useListingPrices } from './useVehicleSalePrice'
import { VehicleSaleActions, VehicleSaleTitle } from './VehicleSaleHeader'
import { VehicleSaleWarrantySection } from './VehicleSaleWarrantySection'
import { VehicleSaleContractSection } from './VehicleSaleContractSection'
import { VehicleSaleFinancingSection } from './VehicleSaleFinancingSection'
import { privateParty } from './vehicle-sale-financing-form'
import { VehicleSaleCancellation, useCancelDialog } from './VehicleSaleCancellation'
import {
  VehicleSaleDepositNotice,
  VehicleSaleNovaPreview,
  VehicleSaleTaxPreview,
  VehicleSaleTradeInSummary,
} from './VehicleSalePreviews'
import { NovaMissingHint, NovaUnknownHint } from './NovaUnknownHint'
import { hasInvalidDateText } from '@/components/ui/date-guard'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'

/** The sale from the route (`new` until it is created) and the stock vehicle it sells. */
function useVehicleSaleRecord() {
  const { id = 'new' } = useParams()
  const [searchParams] = useSearchParams()
  const { data: existing, refetch } = useVehicleSale(id)
  const vehicleId = existing?.vehicle_id || (searchParams.get('vehicleId') ?? '')
  const { vehicle, stockVehicleId, canUpdateSale, canOpenStock } = useSaleVehicle(existing, id, vehicleId)
  // Same query as the banner (shared cache): open recalls make the invoice confirmation warn.
  const { data: notices } = useVehicleNotices(vehicleId, 'OPEN')
  const openNotices = selectOpenRecalls(notices?.data ?? [])
  const { listingPrice, prefillPrice } = useListingPrices(stockVehicleId, id)
  const reloadSale = useCallback(async () => !(await refetch()).isError, [refetch])
  return { reloadSale, id, existing, vehicleId, vehicle, openNotices, listingPrice, prefillPrice, canUpdateSale, stockVehicleId, canOpenStock }
}

function getSaleStatusFlags(
  existing: ReturnType<typeof useVehicleSale>['data'],
  isFinalizing: boolean,
  canUpdate: boolean,
) {
  const isDraft = !existing || existing.status === 'DRAFT'
  return {
    isDraft,
    isCancelled: existing?.status === 'CANCELLED',
    locked: !isDraft || isFinalizing || !canUpdate,
    tradeInPurchase: existing?.trade_in_purchase ?? null,
  }
}

function useVehicleSaleRegistryActions({
  t,
  saleId,
  vehicleId,
  canOpenStock,
  invoiceId,
  isDraft,
  isCancelled,
  isFinalizing,
  isDownloading,
  saveStatus,
  confirmSummary,
  purchasePriceMissing,
  buyerBlocked,
  taxBlocked,
  vehicleOnLoan,
  internalOrderOpen,
  onDownload,
  onFinalize,
  onCancel,
  contractDateMissing,
  tradeInIncomplete,
  onTradeInIncomplete,
}: {
  tradeInIncomplete: boolean
  onTradeInIncomplete: () => void
  contractDateMissing: boolean
  internalOrderOpen: boolean
  onCancel: () => void
  purchasePriceMissing: boolean | undefined
  buyerBlocked: boolean
  taxBlocked: boolean
  vehicleOnLoan: boolean
  canOpenStock: boolean
  invoiceId: string | undefined
  t: ReturnType<typeof useTranslation<'vehicleStock'>>['t']
  saleId: string
  vehicleId: string
  isDraft: boolean
  isCancelled: boolean
  isFinalizing: boolean
  isDownloading: boolean
  saveStatus: string
  confirmSummary: string
  onDownload: () => void
  onFinalize: () => void
}) {
  const navigate = useGuardedNavigate()
  const access = useActionAccess()
  const canDownloadKaufvertrag = selectEffectiveCapabilities(useAuthSession()?.data)?.kaufvertragAt === true
  const saleActions = useMemo(() => createVehicleSaleActions(t), [t])
  const saleRecord = useMemo(
    () => ({
      id: saleId,
      vehicleId,
      isDraft,
      isCancelled,
      isFinalizing,
      isDownloading,
      isSaving: saveStatus === 'saving',
      canOpenStock,
      invoiceId,
      confirmSummary,
      purchasePriceMissing,
      buyerBlocked,
      taxBlocked,
      vehicleOnLoan,
      internalOrderOpen,
      contractDateMissing,
      tradeInIncomplete,
    }),
    [tradeInIncomplete, contractDateMissing, buyerBlocked, internalOrderOpen, taxBlocked, vehicleOnLoan, canOpenStock, invoiceId, confirmSummary, isCancelled, isDownloading, isDraft, isFinalizing, purchasePriceMissing, saleId, saveStatus, vehicleId],
  )
  const saleRunContext = useMemo(
    () => ({ navigate, onDownload, onFinalize, onTradeInIncomplete, onCancel }),
    [navigate, onDownload, onFinalize, onTradeInIncomplete, onCancel],
  )
  const publishedActions = useMemo(() => {
    if (!saleId) return []
    return [
      saleActions.back,
      ...(canDownloadKaufvertrag ? [saleActions.downloadKaufvertrag] : []),
      saleActions.finalize,
      saleActions.cancel,
    ]
  }, [canDownloadKaufvertrag, saleActions.back, saleActions.cancel, saleActions.downloadKaufvertrag, saleActions.finalize, saleId])
  usePublishCurrentRecordActions(
    'vehicle_sale',
    saleRecord,
    publishedActions,
    saleRunContext,
    access,
    t('sale.title'),
  )
}

/** AUT-3585: whether the trade-in form can be invoiced, and the jump to what is wrong with it. */
function useTradeInCheck(tradeInRef: RefObject<VehicleSaleTradeInHandle | null>) {
  const [tradeInIncomplete, setTradeInIncomplete] = useState(false)
  const onTradeInIncomplete = useCallback(() => tradeInRef.current?.revealProblem(), [tradeInRef])
  return { tradeInIncomplete, setTradeInIncomplete, onTradeInIncomplete }
}

/** Invoices what the confirmation showed; a sale changed meanwhile is reloaded instead. */
function useConfirmedFinalize({
  invoicing,
  draft,
  tradeInRef,
  facts,
  currentTradeIn,
  existing,
  reloadSale,
  onReloaded,
  vehicleId,
  isDraft,
}: {
  vehicleId: string
  isDraft: boolean
  existing: ReturnType<typeof useVehicleSale>['data']
  invoicing: ReturnType<typeof useVehicleSaleInvoicing>
  draft: VehicleSaleDraft
  tradeInRef: RefObject<VehicleSaleTradeInHandle | null>
  facts: VehicleSaleDraftFacts
  currentTradeIn: TradeInSummary | null
  reloadSale: () => Promise<boolean>
  onReloaded: (saleId: string) => void
}) {
  // AUT-4697: what the sale ends, and what the user keeps.
  const handOver = useHandOver(vehicleId, undefined, isDraft)
  const onFinalize = useCallback(() => {
    const confirmed = confirmedVehicleSale(facts, currentTradeIn, existing)
    void invoicing.finalize(draft, tradeInRef, confirmed, async () => {
      const reloaded = await reloadSale()
      if (reloaded) onReloaded(draft.saleId)
      return reloaded
    }, handOver.keepIds)
  }, [invoicing, draft, tradeInRef, facts, currentTradeIn, existing, reloadSale, onReloaded, handOver.keepIds])
  return { onFinalize, handOver }
}

/** AUT-4601: until the bank sent the papers, selling this car carries a warning. */
function VehicleSalePapersWarning({ sale }: { sale: VehicleSale | undefined }) {
  const { t } = useTranslation('vehicleStock')
  if (!sale?.loan_papers_missing) return null
  return (
    <Alert variant="destructive">
      <AlertDescription>{t('loan.papersMissing')}</AlertDescription>
    </Alert>
  )
}

/** What the trade-in takes off the price: the value less the bank's loan. */
const tradeInBankAmount = (sale: VehicleSale | undefined) => sale?.trade_in_loan?.bank_amount

function tradeInAllowanceAfterBank(tradeIn: TradeInSummary | null, sale: VehicleSale | undefined) {
  return tradeIn ? tradeInCredit(tradeIn.purchase_price, sale?.trade_in_loan?.bank_amount) : undefined
}

function SaleChangedNotice({ show }: { show: boolean }) {
  const { t } = useTranslation('vehicleStock')
  if (!show) return null
  return (
    <Alert variant="destructive">
      <AlertDescription>{t('sale.changedNotice')}</AlertDescription>
    </Alert>
  )
}

/** A sale refused as changed is shown afresh: the remount fills every field from the reloaded sale. */
export default function VehicleSalePage() {
  const { id = 'new' } = useParams()
  const [reload, setReload] = useState<{ count: number; saleId: string | null }>({ count: 0, saleId: null })
  const onReloaded = useCallback((saleId: string) => setReload(({ count }) => ({ count: count + 1, saleId })), [])
  const onRefresh = useCallback(() => setReload(({ count }) => ({ count: count + 1, saleId: null })), [])
  return <VehicleSaleView key={reload.count} saleChanged={reload.saleId === id} onReloaded={onReloaded} onRefresh={onRefresh} />
}

function VehicleSaleView({
  saleChanged,
  onReloaded,
  onRefresh,
}: {
  saleChanged: boolean
  onReloaded: (saleId: string) => void
  onRefresh: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const { reloadSale, id, existing, vehicleId, vehicle, openNotices, listingPrice, prefillPrice, canUpdateSale, stockVehicleId, canOpenStock } =
    useVehicleSaleRecord()
  const form = useVehicleSaleForm(existing, vehicleId, prefillPrice, vehicle, canUpdateSale)
  const invoicing = useVehicleSaleInvoicing()
  const { isDraft, isCancelled, locked, tradeInPurchase } = getSaleStatusFlags(
    existing,
    invoicing.isFinalizing,
    canUpdateSale,
  )
  const draft = useVehicleSaleAutosave({
    routeSaleId: id,
    existing,
    facts: form.facts,
    enabled: !locked && form.hasRequiredFacts && form.garantie.valid,
    onCreated: form.adoptSale,
  })
  const kaufvertrag = useKaufvertragDownload({ sale: existing, draft, form, isDraft })
  const { onDownload } = kaufvertrag
  const loan = selectSaleLoan(vehicle)
  const tradeInRef = useRef<VehicleSaleTradeInHandle>(null)
  const buyerLabelId = useId()
  // The trade-in form as typed, not the saved one: finalize flushes the form before invoicing.
  const [currentTradeIn, setCurrentTradeIn] = useState<TradeInSummary | null>(null)
  const { tradeInIncomplete, setTradeInIncomplete, onTradeInIncomplete } = useTradeInCheck(tradeInRef)
  const cancelDialog = useCancelDialog()
  const { onFinalize, handOver } = useConfirmedFinalize({ invoicing, draft, tradeInRef, facts: form.facts, currentTradeIn, existing, reloadSale, onReloaded, vehicleId, isDraft })
  // The car as typed plus the stored further positions: what the buyer pays.
  const total = saleTotal(existing, form.priceNumber)
  // AUT-4600: on a leasing sale the driver, not the company, reserved the car and hands in the trade-in.
  const person = privateParty(existing, form.customer)
  const deposit = saleDeposit({
    sale: existing,
    vehicle,
    buyerId: person?.id,
    price: total,
    tradeInAllowance: tradeInAllowanceAfterBank(currentTradeIn, existing),
  })
  const { taxScheme, taxBlock } = saleTax(existing, vehicle)
  const openInternalOrder = existing?.open_internal_order?.order_number
  const confirmSummary = useVehicleSaleConfirmSummary(form, { vehicle, price: total, tradeIn: currentTradeIn, tradeInBank: tradeInBankAmount(existing), deposit, openNotices, taxScheme, financing: existing?.financing, endingParties: handOver.notKept })

  useVehicleSaleRegistryActions({
    t,
    saleId: draft.saleId,
    vehicleId,
    canOpenStock,
    invoiceId: existing?.invoice?.id,
    isDraft,
    isCancelled,
    isFinalizing: invoicing.isFinalizing,
    isDownloading: kaufvertrag.isDownloadingKaufvertrag,
    saveStatus: draft.saveStatus,
    confirmSummary,
    purchasePriceMissing: existing?.purchase_price_missing,
    buyerBlocked: form.buyerBlock.blocked,
    taxBlocked: taxBlock !== null,
    vehicleOnLoan: loan.onLoan !== null,
    internalOrderOpen: Boolean(openInternalOrder),
    contractDateMissing: !form.contractDate,
    tradeInIncomplete,
    onTradeInIncomplete,
    onDownload,
    onFinalize,
    onCancel: cancelDialog.openDialog,
  })

  const handleCustomerChange = (nextCustomer: Customer | null) => {
    if (invoicing.finalizingRef.current) return
    form.selectCustomer(nextCustomer)
  }

  return (
    <div className="space-y-6">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <VehicleSaleTitle vehicleId={stockVehicleId} canOpenStock={canOpenStock} vehicle={vehicle} sale={existing} />
        <VehicleSaleActions
          saleId={draft.saleId}
          saveStatus={draft.saveStatus}
          isDraft={isDraft}
          isCancelled={isCancelled}
          isFinalizing={invoicing.isFinalizing}
          isDownloading={kaufvertrag.isDownloadingKaufvertrag}
          confirmSummary={confirmSummary}
          blockers={{
            purchasePriceMissing: existing?.purchase_price_missing,
            buyerBlocked: form.buyerBlock.blocked,
            taxBlock,
            vehicleOnLoan: loan.onLoan !== null,
            openInternalOrder,
            contractDateMissing: !form.contractDate,
          }}
          onDownload={onDownload}
          onFinalize={onFinalize}
          tradeInIncomplete={tradeInIncomplete}
          onTradeInIncomplete={onTradeInIncomplete}
          onCancel={cancelDialog.openDialog}
        />
      </div>

      <VehicleSaleCancellation
        sale={existing}
        open={cancelDialog.open}
        onOpenChange={cancelDialog.setOpen}
        draft={draft}
        tradeInRef={tradeInRef}
        reloadSale={reloadSale}
        onReload={onRefresh}
      />

      <SaleChangedNotice show={saleChanged} />
      <VehicleSaleTaxControls sale={existing} locked={locked} block={taxBlock} />
      <VehicleNoticeBanner vehicleId={vehicleId} />
      <VehicleSaleLoanNotice loan={loan} isDraft={isDraft} />
      <VehicleSalePapersWarning sale={existing} />
      <HandOverSection vehicleId={vehicleId} handOver={handOver} />

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-4">
          <div className="space-y-1 text-sm">
            <span id={buyerLabelId} className="text-muted-foreground">{t('sale.buyer')}</span>
            <fieldset disabled={locked} className="contents">
              <CustomerSearch value={form.customer} onChange={handleCustomerChange} labelledBy={buyerLabelId} />
            </fieldset>
            <VehicleSaleReservedHint vehicle={vehicle} isDraft={isDraft} />
            <BuyerBlockNotice block={form.buyerBlock} />
          </div>
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">{t('seller.label')}</span>
            <SellerSelect
              employees={form.seller.employees}
              value={form.seller.sellerId}
              onChange={form.seller.selectSeller}
              emptyLabel={t('seller.none')}
              label={t('seller.label')}
              disabled={locked}
            />
          </label>
          <VehicleSaleTradeInSection
            ref={tradeInRef}
            saleId={draft.saleId}
            salePrice={total}
            purchase={tradeInPurchase}
            editable={!locked}
            customer={person}
            bankAmount={tradeInBankAmount(existing)}
            actualValueApplies={existing?.trade_in_actual_value_applies}
            onCurrentChange={setCurrentTradeIn}
            onIncompleteChange={setTradeInIncomplete}
          />
          <PurchaseLoanSection purchase={tradeInPurchase} />
        </div>
        <div className="space-y-4">
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">{t('sale.salePriceGross')}</span>
            <NumberField
              kind="amount"
              disabled={locked}
              value={form.salePrice}
              onValueChange={form.setSalePrice}
            />
          </label>
          <VehicleSalePriceNotes form={form} listingPrice={listingPrice} vehicle={vehicle} hideMargin={taxScheme === 'standard'} />
          <VehicleSaleLines
            sale={existing}
            saleId={draft.saleId}
            locked={locked}
            standard={taxScheme === 'standard'}
            beforeChange={draft.saveIfChanged}
          />
          <VehicleSaleDepositNotice deposit={deposit} />
          <VehicleSaleDownPayments saleId={draft.saleId} isDraft={isDraft} deposit={deposit} />
          <VehicleSaleFinancingSection
            sale={existing}
            buyer={form.customer}
            price={total}
            beforeSave={draft.saveIfChanged}
            onSaved={onRefresh}
          />
          <VehicleSaleWarrantySection
            form={form}
            sale={existing}
            vehicle={vehicle}
            locked={locked}
            onCorrected={onRefresh}
            shorteningSaveError={draft.shorteningSaveError}
            clearShorteningSaveError={() => draft.setShorteningSaveError(null)}
            onFirstRegistrationSaved={() => {
              draft.setShorteningSaveError(null)
              // The refused sale save is retried now that the server knows the date; a new refusal shows inline.
              // Not with an invalid contract or handover date; the autosave sends it once that is corrected.
              if (!hasInvalidDateText()) void draft.saveIfChanged().catch(() => undefined)
            }}
          />
          <CapabilityGate capability="kaufvertragAt">
            <VehicleSaleContractSection form={form} locked={locked} />
          </CapabilityGate>
          <CapabilityGate capability="nova">
            <NovaUnknownHint vehicle={vehicle} isDraft={isDraft} />
            <NovaMissingHint vehicle={vehicle} sale={existing} isDraft={isDraft} />
            <VehicleSaleNovaPreview vehicle={vehicle} />
          </CapabilityGate>
        </div>
      </div>

      <VehicleSaleTaxPreview sale={existing} vehicle={vehicle} />
      <VehicleSaleTradeInSummary sale={existing} />
      <VehicleSaleTradeInValue sale={existing} draft={draft} tradeInRef={tradeInRef} reloadSale={reloadSale} onReload={onRefresh} />
      <RecordTasksCard type="vehicle_sale" id={existing?.id} />
      <VehicleSaleLeaveGuard draft={draft} tradeInRef={tradeInRef} locked={locked} />
    </div>
  )
}
