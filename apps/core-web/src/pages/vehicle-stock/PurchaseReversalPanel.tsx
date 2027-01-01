import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { can } from '@/access/access'
import {
  useCreateVehiclePurchase,
  useReverseVehiclePurchase,
  useVehiclePurchaseReversal,
  type CreateVehiclePurchaseInput,
  type VehiclePurchaseReversalStatus,
} from '@/api/vehicle-stock'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createVehiclePurchaseReverseAction,
  type VehiclePurchaseReversalContext,
} from '@/features/actions/vehicle-purchase-reversal-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnly } from '@/lib/format'
import { PurchaseReversalDialog, type PurchaseReversalRequest } from './PurchaseReversalDialog'

const REASON_ID = 'purchase-reversal-blocked'

type BlockedCode = NonNullable<VehiclePurchaseReversalStatus['blockedCode']>

function bankPaidReason(t: TFunction<'vehicleStock'>, payment: VehiclePurchaseReversalStatus['bankPayment']): string | null {
  if (!payment) return null
  return t('purchase.reversal.blocked.bankPaid', {
    bank: payment.bank,
    amount: formatCurrency(Number(payment.amount)),
    date: formatIsoDateOnly(payment.paidOn),
  })
}

function blockedReason(t: TFunction<'vehicleStock'>, status: VehiclePurchaseReversalStatus | undefined): string | null {
  if (status?.blockedCode === 'VEHICLE_PURCHASE_REVERSAL_BANK_PAID') return bankPaidReason(t, status.bankPayment)
  return codeReason(t, status?.blockedCode)
}

function codeReason(t: TFunction<'vehicleStock'>, code: BlockedCode | null | undefined): string | null {
  switch (code) {
    case 'VEHICLE_PURCHASE_REVERSAL_TRADE_IN':
      return t('purchase.reversal.blocked.tradeIn')
    case 'VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD':
      return t('purchase.reversal.blocked.sold')
    case 'VEHICLE_PURCHASE_REVERSAL_IN_PREP':
      return t('purchase.reversal.blocked.inPrep')
    case 'VEHICLE_PURCHASE_REVERSAL_RESERVED':
      return t('purchase.reversal.blocked.reserved')
    case 'VEHICLE_PURCHASE_REVERSAL_WORKSHOP_COST':
      return t('purchase.reversal.blocked.workshopCost')
    case 'VEHICLE_PURCHASE_REVERSAL_MOVED':
      return t('purchase.reversal.blocked.moved')
    case 'VEHICLE_PURCHASE_REVERSAL_SUPPLIER_BILL':
      return t('purchase.reversal.blocked.supplierBill')
    case 'FISCAL_PERIOD_LOCKED':
    case 'FISCAL_PERIOD_IN_CLOSING':
      return t('purchase.reversal.blocked.periodLocked')
    default:
      return null
  }
}

/** Cancels the purchase, then optionally opens a new draft with the same data ("correct"). */
function useCancelPurchase(purchaseId: string, draft: CreateVehiclePurchaseInput | null, close: () => void) {
  const { t } = useTranslation('vehicleStock')
  const navigate = useNavigate()
  const reverse = useReverseVehiclePurchase()
  const create = useCreateVehiclePurchase()

  const openCorrection = async (payload: CreateVehiclePurchaseInput) => {
    try {
      const created = await create.mutateAsync(payload)
      navigate(`/vehicle-stock/purchases/${created.id}`)
    } catch (error) {
      toast.error(getErrorMessage(error, t('purchase.reversal.draftFailed')))
    }
  }

  const submit = async ({ reason, correct }: PurchaseReversalRequest) => {
    let plateNotRestored: string | undefined
    try {
      ;({ plateNotRestored } = await reverse.mutateAsync({ id: purchaseId, reason }))
    } catch (error) {
      toast.error(getErrorMessage(error, t('purchase.reversal.failed')))
      return
    }
    close()
    toast.success(t('purchase.reversal.done'))
    if (plateNotRestored) toast.warning(t('purchase.reversal.plateNotRestored', { plate: plateNotRestored }))
    if (correct && draft) await openCorrection(draft)
  }

  return { submit, pending: reverse.isPending || create.isPending }
}

type Props = {
  purchaseId: string
  /** The loaded purchase; the panel only shows for a received one. */
  purchase: { status: string } | undefined
  /** The purchase data a correction starts from. */
  draft: CreateVehiclePurchaseInput | null
}

/** "Ankauf stornieren" on a received purchase, for owner and admin (AUT-3576). */
export function PurchaseReversalPanel({ purchaseId, purchase, draft }: Props) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const visible = purchase?.status === 'RECEIVED' && can(access, 'vehicle_purchase.reverse')
  const { data: status, isError: statusFailed } = useVehiclePurchaseReversal(purchaseId, visible)
  const [open, setOpen] = useState(false)
  const { submit, pending } = useCancelPurchase(purchaseId, draft, () => setOpen(false))

  const action = useMemo(
    () => createVehiclePurchaseReverseAction(t, status?.eligible === true),
    [t, status?.eligible],
  )
  const record = useMemo(() => ({ id: purchaseId }), [purchaseId])
  const runContext = useMemo<VehiclePurchaseReversalContext>(() => ({ openDialog: () => setOpen(true) }), [])
  const definitions = useMemo(() => (visible ? [action] : []), [action, visible])
  usePublishCurrentRecordActions('vehicle_purchase', record, definitions, runContext, access, t('purchase.title'))

  if (!visible) return null
  const reason = statusFailed ? t('purchase.reversal.statusFailed') : blockedReason(t, status)

  return (
    <div className="mt-4 flex flex-col items-start gap-1">
      <RegistryActionButton
        action={action}
        record={record}
        runContext={runContext}
        access={access}
        variant="outline"
        className="min-h-11"
        aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
      />
      <DisabledReason id={REASON_ID} reason={reason} />
      <PurchaseReversalDialog open={open} pending={pending} canCorrect={draft !== null} onOpenChange={setOpen} onSubmit={(request) => void submit(request)} />
    </div>
  )
}
