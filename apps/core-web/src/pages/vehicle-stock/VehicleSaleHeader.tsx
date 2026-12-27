import { useId, useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useGuardedNavigate } from '@/hooks/useGuardedNavigate'
import { ArrowLeft } from 'lucide-react'
import { CapabilityGate } from '@/components/CapabilityGate'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { VehicleSale, VehicleStockDetail } from '@/api/vehicle-stock'
import { executeEntityAction } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { NotDeliverableBadge } from './arrival/ArrivalBlockedBadge'
import { saleTaxScheme } from './sale-tax'
import { createVehicleSaleActions, vehicleSaleBackLabel } from '@/features/actions/vehicle-stock-actions'

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

/** Everything that keeps a draft from being invoiced. */
export type FinalizeBlockers = {
  vehicleOnLoan: boolean
  buyerBlocked: boolean
  purchasePriceMissing?: boolean
  taxBlock: 'unconfirmed' | null
  /** Number of the car's internal order that is not finished yet (AUT-4551). */
  openInternalOrder?: string
  /** The draft has no contract date (AUT-3582). */
  contractDateMissing?: boolean
  /** The trade-in on the form is incomplete or invalid (AUT-3584). */
  tradeInBlocked?: boolean
}

const SAVE_STATUS_CLASS: Record<Exclude<SaveStatus, 'idle'>, string> = {
  saving: 'text-muted-foreground',
  saved: 'text-success',
  error: 'text-destructive',
}

/** Top-left context: back link, title, vehicle, status and the invoice of the sale. */
export function VehicleSaleTitle({
  vehicleId,
  vehicle,
  sale,
  canOpenStock,
}: {
  canOpenStock: boolean
  vehicleId: string
  vehicle: VehicleStockDetail | undefined
  sale: VehicleSale | undefined
}) {
  const { t } = useTranslation('vehicleStock')
  const navigate = useGuardedNavigate()
  const saleActions = useMemo(() => createVehicleSaleActions(t), [t])
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0 max-sm:min-h-11 max-sm:min-w-11"
        aria-label={vehicleSaleBackLabel(t, vehicleId, canOpenStock ? undefined : { invoiceId: sale?.invoice?.id })}
        data-action-id={saleActions.back.id}
        onClick={() =>
          executeEntityAction(
            saleActions.back,
            {
              id: sale?.id ?? '',
              vehicleId,
              isDraft: false,
              isCancelled: false,
              isFinalizing: false,
              isDownloading: false,
              isSaving: false,
              canOpenStock,
              invoiceId: sale?.invoice?.id,
            },
            { navigate, onDownload: () => {}, onFinalize: () => {} },
          )
        }
      >
        <ArrowLeft className="h-4 w-4" />
      </Button>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('sale.title')}</h1>
        <p className="text-muted-foreground">
          {vehicle
            ? t('sale.vehicleSummary', {
                year: vehicle.year,
                make: vehicle.make,
                model: vehicle.model,
                taxMode: t(`tax.${saleTaxScheme(sale, vehicle)}`),
              })
            : t('sale.subtitleFallback')}
        </p>
        {vehicle?.vin ? <p className="text-sm text-muted-foreground">{t('sale.vinLine', { vin: vehicle.vin })}</p> : null}
      </div>
      {sale ? (
        <StatusBadge status={sale.status} label={sale.status === 'CANCELLED' ? t('sale.cancel.badge') : undefined} />
      ) : null}
      {vehicle?.not_deliverable ? <NotDeliverableBadge /> : null}
      {sale?.invoice ? (
        <Link
          to={`/sales/invoices/${sale.invoice.id}`}
          className="text-sm font-medium text-foreground underline-offset-4 hover:underline"
        >
          {sale.invoice.invoice_number
            ? t('sale.invoiceLink', { number: sale.invoice.invoice_number })
            : t('sale.openInvoice')}
        </Link>
      ) : null}
    </div>
  )
}

/** The one line under the disabled invoice button: the running loan, buyer block, missing purchase price, tax type. */
function finalizeBlockReason(
  t: TFunction<'vehicleStock'>,
  { isDraft, isCancelled }: { isDraft: boolean; isCancelled: boolean },
  { vehicleOnLoan, buyerBlocked, purchasePriceMissing, taxBlock, openInternalOrder }: FinalizeBlockers,
) {
  if (isCancelled) return t('sale.cancel.finalizeBlocked')
  if (isDraft && vehicleOnLoan) return t('sale.loan.finalizeBlocked')
  if (buyerBlocked) return t('sale.buyerBlockedFinalize')
  if (purchasePriceMissing) return t('sale.purchasePriceMissing')
  if (isDraft && openInternalOrder) return t('sale.lines.internalOrder.finalizeBlocked', { number: openInternalOrder })
  return taxBlock === 'unconfirmed' ? t('sale.blockedTaxUnconfirmed') : null
}

/** What is still open on the form itself: the trade-in (AUT-3584), then the contract date (AUT-3582). */
function draftFormReason(t: TFunction<'vehicleStock'>, { tradeInBlocked, contractDateMissing }: FinalizeBlockers) {
  if (tradeInBlocked) return t('sale.tradeIn.finalizeBlocked')
  return contractDateMissing ? t('sale.contractDateMissing') : null
}

/** The form's own gaps are named once nothing else blocks the invoice. */
function invoiceButtonReason(
  t: TFunction<'vehicleStock'>,
  status: { isDraft: boolean; isCancelled: boolean },
  blockers: FinalizeBlockers,
) {
  const reason = finalizeBlockReason(t, status, blockers)
  if (reason) return reason
  return status.isDraft ? draftFormReason(t, blockers) : null
}

function SaveStatusLabel({ status }: { status: SaveStatus }) {
  const { t } = useTranslation('vehicleStock')
  if (status === 'idle') return null
  return <span className={`text-sm ${SAVE_STATUS_CLASS[status]}`}>{t(`sale.saveStatus.${status}`)}</span>
}

/** The state the two top-right actions are judged by. */
function useSaleActionRecord({
  saleId,
  saveStatus,
  isDraft,
  isCancelled,
  isFinalizing,
  isDownloading,
  confirmSummary,
  blockers: { purchasePriceMissing, buyerBlocked, taxBlock, vehicleOnLoan, openInternalOrder, contractDateMissing, tradeInBlocked },
}: {
  saleId: string
  saveStatus: SaveStatus
  isDraft: boolean
  isCancelled: boolean
  isFinalizing: boolean
  isDownloading: boolean
  confirmSummary: string
  blockers: FinalizeBlockers
}) {
  const taxBlocked = taxBlock !== null
  const internalOrderOpen = Boolean(openInternalOrder)
  return useMemo(
    () => ({
      id: saleId,
      vehicleId: '',
      isDraft,
      isCancelled,
      isFinalizing,
      isDownloading,
      isSaving: saveStatus === 'saving',
      confirmSummary,
      purchasePriceMissing,
      buyerBlocked,
      taxBlocked,
      vehicleOnLoan,
      internalOrderOpen,
      contractDateMissing,
      tradeInBlocked,
    }),
    [tradeInBlocked, contractDateMissing, buyerBlocked, internalOrderOpen, taxBlocked, vehicleOnLoan, confirmSummary, isCancelled, isDownloading, isDraft, isFinalizing, purchasePriceMissing, saleId, saveStatus],
  )
}

/** Top-right actions: autosave status, Kaufvertrag PDF and invoicing. */
export function VehicleSaleActions({
  saleId,
  saveStatus,
  isDraft,
  isCancelled,
  isFinalizing,
  isDownloading,
  confirmSummary,
  blockers,
  onDownload,
  onFinalize,
  onCancel,
}: {
  onCancel: () => void
  blockers: FinalizeBlockers
  saleId: string
  saveStatus: SaveStatus
  isDraft: boolean
  isCancelled: boolean
  isFinalizing: boolean
  isDownloading: boolean
  confirmSummary: string
  onDownload: () => void
  onFinalize: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  const navigate = useGuardedNavigate()
  const access = useActionAccess()
  const saleActions = useMemo(() => createVehicleSaleActions(t), [t])
  const record = useSaleActionRecord({
    saleId,
    saveStatus,
    isDraft,
    isCancelled,
    isFinalizing,
    isDownloading,
    confirmSummary,
    blockers,
  })
  const runContext = useMemo(
    () => ({ navigate, onDownload, onFinalize, onCancel }),
    [navigate, onDownload, onFinalize, onCancel],
  )
  const reasonId = useId()
  const reason = invoiceButtonReason(t, { isDraft, isCancelled }, blockers)
  return (
    <div className="flex flex-wrap items-start gap-3">
      <SaveStatusLabel status={saveStatus} />
      <CapabilityGate capability="kaufvertragAt">
        <RegistryActionButton
          action={saleActions.downloadKaufvertrag}
          record={record}
          runContext={runContext}
          access={access}
          variant="outline"
          whenUnavailable="disable"
          className="max-sm:min-h-11"
        />
      </CapabilityGate>
      {/* Shown only for a saved draft: the action is hidden whenever it cannot run. */}
      <RegistryActionButton
        action={saleActions.cancel}
        record={record}
        runContext={runContext}
        access={access}
        variant="outline"
        className="max-sm:min-h-11"
      />
      {/* Server-confirmed fiscal posting: only this button shows pending, the label stays (same look as SubmitButtonPending). */}
      <div className="flex flex-col items-start gap-1 sm:items-end">
        <RegistryActionButton
          action={saleActions.finalize}
          record={record}
          runContext={runContext}
          access={access}
          variant="default"
          showIcon={false}
          loading={isFinalizing}
          whenUnavailable="disable"
          aria-busy={isFinalizing}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          className="max-sm:min-h-11"
        />
        <DisabledReason id={reasonId} reason={reason} />
      </div>
    </div>
  )
}
