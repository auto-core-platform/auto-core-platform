import { useTranslation } from 'react-i18next'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { isWorkOrderInvoiceOpenable } from '@/features/actions/work-order-detail-actions'
import type { WorkshopOrderCheckoutStep } from '../hooks/useWorkshopOrderCheckout'
import { WorkOrderDetailActionButton, type WorkOrderDetailActionBinding } from './WorkOrderDetailActionButton'

const BLOCKED_REASON_ID = 'checkout-pay-disabled-reason'

/**
 * The one button of a finished order, with the way without a payment under it: "Rechnung erstellen" for account
 * customers and leasing, or the existing invoice.
 */
export function WorkshopCheckoutButtons({
  step,
  actionBinding,
  onToggleCheckout,
}: {
  step: WorkshopOrderCheckoutStep
  actionBinding: WorkOrderDetailActionBinding
  onToggleCheckout: () => void
}) {
  const { t } = useTranslation('workshop')
  const openable = isWorkOrderInvoiceOpenable(actionBinding.record)
  return (
    <div className="flex w-full flex-col items-stretch gap-1 md:w-auto md:items-end">
      <RegistryActionButton
        action={step.action}
        record={step.record}
        runContext={step.context}
        access={step.access}
        variant="default"
        size="lg"
        className="max-md:min-h-11 max-md:px-4"
        showIcon={false}
        aria-describedby={disabledReasonDescribedBy(BLOCKED_REASON_ID, step.blockedReason)}
      />
      <DisabledReason id={BLOCKED_REASON_ID} reason={step.blockedReason} />
      <WorkOrderDetailActionButton
        binding={actionBinding}
        actionId={openable ? ENTITY_ACTION_IDS.workOrderOpenInvoice : ENTITY_ACTION_IDS.workOrderCheckout}
        page={{ toggleCheckout: onToggleCheckout }}
        variant="link"
        size="sm"
        showIcon={false}
        label={openable ? undefined : t('checkoutPay.invoiceOnly')}
        className="min-h-11"
      />
    </div>
  )
}
