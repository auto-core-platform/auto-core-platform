import { useCallback, useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useConfirmVehiclePurchaseTax, type VehiclePurchase } from '@/api/vehicle-stock'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehiclePurchaseConfirmTaxAction } from '@/features/actions/vehicle-tax-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { PurchaseTaxFields } from './PurchaseTaxFields'
import { purchaseTaxGap, type PurchaseTaxForm } from './purchase-tax'

/** The one-line reason for a missing tax answer, or null. */
export function useTaxGapReason(gap: ReturnType<typeof purchaseTaxGap>): string | null {
  const { t } = useTranslation('vehicleStock')
  if (gap === 'basis') return t('purchase.tax.reasonBasis')
  if (gap === 'invoice') return t('purchase.tax.reasonInvoice')
  return null
}

/** Old stock without an answer, and trade-ins (the form cannot edit them), are answered with their own button. */
function canAnswerLater(purchase: VehiclePurchase | undefined, business: boolean): purchase is VehiclePurchase {
  if (!purchase || !business) return false
  if (purchase.status === 'RECEIVED') return !purchase.tax_basis
  return purchase.status === 'DRAFT' && purchase.acquisition_kind === 'TRADE_IN'
}

function ConfirmTaxButton({ purchaseId, form }: { purchaseId: string; form: PurchaseTaxForm }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const { mutateAsync, isPending } = useConfirmVehiclePurchaseTax()
  const reasonId = useId()
  const reason = useTaxGapReason(purchaseTaxGap(form, true))
  const action = useMemo(() => createVehiclePurchaseConfirmTaxAction(t), [t])

  const { tax_basis, seller_invoice_number } = form
  const save = useCallback(async () => {
    if (!tax_basis) return
    try {
      await mutateAsync({
        id: purchaseId,
        data: { tax_basis, seller_invoice_number: seller_invoice_number.trim() || undefined },
      })
      toast.success(t('purchase.tax.confirmed'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('purchase.tax.confirmFailed')))
    }
  }, [mutateAsync, purchaseId, seller_invoice_number, t, tax_basis])
  const ready = !reason && !isPending
  const record = useMemo(() => ({ id: purchaseId, ready }), [purchaseId, ready])
  const runContext = useMemo(() => ({ save }), [save])
  const definitions = useMemo(() => [action], [action])
  usePublishCurrentRecordActions('vehicle_purchase', record, definitions, runContext, access, t('purchase.title'))
  return (
    <div className="flex flex-col items-start gap-1 md:col-span-2">
      <p className="text-sm text-warning">{t('purchase.tax.unanswered')}</p>
      <RegistryActionButton
        action={action}
        record={record}
        runContext={runContext}
        access={access}
        showIcon={false}
        className="max-sm:min-h-11"
        aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
      />
      <DisabledReason id={reasonId} reason={reason} />
    </div>
  )
}

export function PurchaseTaxSection({
  purchase,
  form,
  business,
  isDraft,
  onChange,
}: {
  purchase: VehiclePurchase | undefined
  form: PurchaseTaxForm
  business: boolean
  isDraft: boolean
  onChange: (patch: Partial<PurchaseTaxForm>) => void
}) {
  const answerLater = canAnswerLater(purchase, business)
  return (
    <>
      <PurchaseTaxFields
        form={form}
        business={business}
        typeDisabled={!isDraft}
        answerDisabled={!isDraft && !answerLater}
        onChange={onChange}
      />
      {answerLater ? <ConfirmTaxButton purchaseId={purchase.id} form={form} /> : null}
    </>
  )
}
