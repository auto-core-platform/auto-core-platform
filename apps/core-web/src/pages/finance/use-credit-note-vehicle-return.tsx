import * as React from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { can } from '@/access/access'
import type { DocumentNotice } from '@/components/document/DocumentNotices'
import { PageCard } from '@/components/page/PageCard'
import { useRecordActions } from '@/components/page/page-actions'
import { Button } from '@/components/ui/button'
import { useStableRun } from '@/features/actions/use-stable-run'
import {
  createVehicleSaleReverseAction,
  type VehicleSaleReversalContext,
} from '@/features/actions/vehicle-sale-reversal-actions'
import {
  useReverseVehicleSale,
  useVehicleSaleReversal,
  type VehicleSaleReversalStatus,
  type VehicleSaleTradeInChoice,
} from '@/api/vehicle-stock'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { VehicleReturnDialog } from './VehicleReturnDialog'
import { toastSaved } from '@/components/custom-fields/cleared-fields'

function blockedText(t: TFunction<'finance'>, code: NonNullable<VehicleSaleReversalStatus['blockedCode']>): string {
  switch (code) {
    case 'VEHICLE_SALE_REVERSAL_NOT_MARGIN_STOCK':
      return t('creditNotes.detail.vehicleReturn.blocked.VEHICLE_SALE_REVERSAL_NOT_MARGIN_STOCK')
    default:
      return t('creditNotes.detail.vehicleReturn.blocked.VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD')
  }
}

/** The take-back run by the main button and Cmd+K; a sale with a trade-in asks in the dialog first (AUT-4418). */
function useVehicleTakeBack(vehicleSaleId: string | null | undefined, reversal: VehicleSaleReversalStatus | undefined) {
  const { t } = useTranslation('finance')
  const reverse = useReverseVehicleSale()
  const [open, setOpen] = React.useState(false)
  const eligible = reversal?.eligible === true
  const tradeIn = reversal?.tradeIn ?? null
  const asksInDialog = tradeIn !== null
  const action = React.useMemo(() => createVehicleSaleReverseAction(t, eligible, asksInDialog), [t, eligible, asksInDialog])
  const takeBack = useStableRun(async (tradeInChoice?: VehicleSaleTradeInChoice) => {
    if (!vehicleSaleId) return
    try {
      const returned = await reverse.mutateAsync({ id: vehicleSaleId, tradeIn: tradeInChoice })
      setOpen(false)
      toastSaved(t('creditNotes.detail.vehicleReturn.toast.done'), returned.cleared_custom_fields)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('creditNotes.detail.vehicleReturn.toast.failed')))
    }
  })
  const runContext = React.useMemo<VehicleSaleReversalContext>(
    () => ({
      onReverse: async () => {
        if (asksInDialog) setOpen(true)
        else await takeBack()
      },
    }),
    [asksInDialog, takeBack],
  )
  const dialog = tradeIn ? (
    <VehicleReturnDialog
      open={open}
      onOpenChange={setOpen}
      tradeIn={tradeIn}
      pending={reverse.isPending}
      onSubmit={(choice) => void takeBack(choice)}
    />
  ) : null
  return { action, runContext, dialog, pending: reverse.isPending }
}

/** Only for members who may open the vehicle page: accounting reads the sale, not the vehicle. */
function vehicleLink(reversal: VehicleSaleReversalStatus, access: Access) {
  return can(access, 'vehicle.read') ? <VehicleLink reversal={reversal} /> : undefined
}

function VehicleLink({ reversal }: { reversal: VehicleSaleReversalStatus }) {
  const { t } = useTranslation('finance')
  return (
    <Button variant="outline" size="sm" className="max-sm:min-h-11 pointer-coarse:min-h-11" asChild>
      <Link to={APP_ROUTE_PATHS.vehicleDetail.replace(':id', reversal.vehicleId)}>{t('creditNotes.detail.vehicleReturn.openVehicle')}</Link>
    </Button>
  )
}

/** The question with the way it goes on: the main button, the reason why not, or who does it. */
function ReturnQuestion({ reversal, canReverse }: { reversal: VehicleSaleReversalStatus; canReverse: boolean }) {
  const { t } = useTranslation('finance')
  return (
    <div data-testid="credit-note-vehicle-return-hint">
      <span className="font-medium">{t('creditNotes.detail.vehicleReturn.title', { sale: reversal.saleNumber })}</span>{' '}
      {reversal.blockedCode ? (
        <span data-testid="credit-note-vehicle-return-blocked">{blockedText(t, reversal.blockedCode)}</span>
      ) : canReverse ? null : (
        <span data-testid="credit-note-vehicle-return-readonly">{t('creditNotes.detail.vehicleReturn.readOnly')}</span>
      )}
    </div>
  )
}

/** These two mean that the credit note is no return of the vehicle at all. */
const NO_RETURN: readonly VehicleSaleReversalStatus['blockedCode'][] = ['VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED', 'VEHICLE_SALE_REVERSAL_NOT_INVOICED']

/**
 * A finalized credit note of a vehicle sale: the vehicle is never taken back automatically (a credit note can have
 * other reasons), so the page offers it as one explicit step (AUT-2946).
 */
export function useCreditNoteVehicleReturn(creditNote: CreditNoteResponseDto, vehicleSaleId: string | null | undefined, access: Access, name: string) {
  const { t } = useTranslation('finance')
  const canRead = can(access, 'vehicle_sale.read')
  const { data, isLoading } = useVehicleSaleReversal(vehicleSaleId, canRead && creditNote.status === 'FINALIZED')
  const reversal = creditNote.status === 'FINALIZED' ? data : undefined
  const canReverse = can(access, 'vehicle_sale.reverse')
  const { action, runContext, dialog, pending } = useVehicleTakeBack(vehicleSaleId, reversal)
  // Offer the step only on credit notes that belong to a vehicle sale.
  const hasReversal = reversal !== undefined
  const steps = React.useMemo(() => (hasReversal ? [{ place: 'main' as const, action, loading: pending }] : []), [action, hasReversal, pending])
  const actions = useRecordActions('credit_note', { record: creditNote, context: runContext, steps, name })

  const done = reversal?.status === 'REVERSED'
  const card = done ? (
    <PageCard key="vehicle" title={t('creditNotes.detail.vehicleReturn.doneTitle', { sale: reversal.saleNumber })} testId="credit-note-vehicle-return-done">
      {vehicleLink(reversal, access)}
    </PageCard>
  ) : null
  const notice: DocumentNotice | null =
    reversal && !done && !NO_RETURN.includes(reversal.blockedCode)
      ? { id: 'vehicle-return', tone: 'info', content: <ReturnQuestion reversal={reversal} canReverse={canReverse} />, action: vehicleLink(reversal, access) }
      : null
  return { actions, card, notice, dialog, isLoading }
}
