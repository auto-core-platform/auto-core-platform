import * as React from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { can } from '@/access/access'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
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

function blockedText(t: TFunction<'finance'>, code: NonNullable<VehicleSaleReversalStatus['blockedCode']>): string {
  switch (code) {
    case 'VEHICLE_SALE_REVERSAL_NOT_MARGIN_STOCK':
      return t('creditNotes.detail.vehicleReturn.blocked.VEHICLE_SALE_REVERSAL_NOT_MARGIN_STOCK')
    default:
      return t('creditNotes.detail.vehicleReturn.blocked.VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD')
  }
}

/** The take-back run by the button and Cmd+K; a sale with a trade-in asks in the dialog first (AUT-4418). */
function useVehicleTakeBack(vehicleSaleId: string | null | undefined, reversal: VehicleSaleReversalStatus | undefined) {
  const { t } = useTranslation('finance')
  const reverse = useReverseVehicleSale()
  const [open, setOpen] = React.useState(false)
  const eligible = reversal?.eligible === true
  const tradeIn = reversal?.tradeIn ?? null
  const asksInDialog = tradeIn !== null
  const action = React.useMemo(() => createVehicleSaleReverseAction(t, eligible, asksInDialog), [t, eligible, asksInDialog])
  const takeBack = React.useCallback(
    async (tradeInChoice?: VehicleSaleTradeInChoice) => {
      if (!vehicleSaleId) return
      try {
        await reverse.mutateAsync({ id: vehicleSaleId, tradeIn: tradeInChoice })
        setOpen(false)
        toast.success(t('creditNotes.detail.vehicleReturn.toast.done'))
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('creditNotes.detail.vehicleReturn.toast.failed')))
      }
    },
    [reverse, t, vehicleSaleId],
  )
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

type Props = {
  creditNote: CreditNoteResponseDto
  vehicleSaleId: string | null | undefined
  access: Access
}

/**
 * Notice on a finalized credit note of a vehicle sale: the vehicle is never taken back automatically
 * (a credit note can have other reasons), so the page offers it as one explicit action (AUT-2946).
 */
export function CreditNoteVehicleReturnHint({ creditNote, vehicleSaleId, access }: Props) {
  const { t } = useTranslation('finance')
  const canRead = can(access, 'vehicle_sale.read')
  const { data: reversal } = useVehicleSaleReversal(vehicleSaleId, canRead && creditNote.status === 'FINALIZED')
  const canReverse = can(access, 'vehicle_sale.reverse')

  const { action, runContext, dialog, pending } = useVehicleTakeBack(vehicleSaleId, reversal)
  // Offer the palette action only on credit notes that belong to a vehicle sale.
  const hasReversal = reversal !== undefined
  const definitions = React.useMemo(() => (hasReversal ? [action] : []), [action, hasReversal])
  usePublishCurrentRecordActions('credit_note', creditNote, definitions, runContext, access, creditNote.creditNumber ?? creditNote.id)

  if (!reversal || creditNote.status !== 'FINALIZED') return null

  const vehicleLink = (
    <Link
      to={APP_ROUTE_PATHS.vehicleDetail.replace(':id', reversal.vehicleId)}
      className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline"
    >
      {t('creditNotes.detail.vehicleReturn.openVehicle')}
    </Link>
  )

  if (reversal.status === 'REVERSED') {
    return (
      <Alert data-testid="credit-note-vehicle-return-done">
        <AlertTitle as="h3">{t('creditNotes.detail.vehicleReturn.doneTitle', { sale: reversal.saleNumber })}</AlertTitle>
        {vehicleLink}
      </Alert>
    )
  }

  if (reversal.blockedCode === 'VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED' || reversal.blockedCode === 'VEHICLE_SALE_REVERSAL_NOT_INVOICED') {
    return null
  }

  return (
    <Alert data-testid="credit-note-vehicle-return-hint">
      <AlertTitle as="h3">{t('creditNotes.detail.vehicleReturn.title', { sale: reversal.saleNumber })}</AlertTitle>
      {reversal.blockedCode ? (
        <p className="mt-2 text-sm" data-testid="credit-note-vehicle-return-blocked">
          {blockedText(t, reversal.blockedCode)}
        </p>
      ) : canReverse ? (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <RegistryActionButton
            action={action}
            record={creditNote}
            access={access}
            runContext={runContext}
            variant="outline"
            className="min-h-11"
            loading={pending}
          />
          {vehicleLink}
          {dialog}
        </div>
      ) : (
        <p className="mt-2 text-sm" data-testid="credit-note-vehicle-return-readonly">
          {t('creditNotes.detail.vehicleReturn.readOnly')}
        </p>
      )}
    </Alert>
  )
}
