import { normalizeApiError } from '@/api/api-error'
import { requestEntityActionConfirm } from '@/features/actions/action-confirm-host'
import { i18n } from '@/lib/i18n'

export const RECALL_BILLING_CODE = 'RECALL_BILLING_CONFIRMATION_REQUIRED'

function askToBillCustomer(): Promise<boolean> {
  return new Promise((resolve) => {
    const t = i18n.getFixedT(null, 'workshop')
    requestEntityActionConfirm({
      title: t('recallBilling.confirmTitle'),
      description: t('recallBilling.confirmText'),
      confirmLabel: t('recallBilling.confirm'),
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    })
  })
}

/** AUT-4590: a draft that would bill recall work to the customer is sent again once that is confirmed. */
export async function withRecallBillingConfirmation<T>(send: (confirmed: boolean) => Promise<T>): Promise<T> {
  try {
    return await send(false)
  } catch (error: unknown) {
    if (normalizeApiError(error)?.code !== RECALL_BILLING_CODE) throw error
    if (!(await askToBillCustomer())) {
      throw new Error(i18n.t('recallBilling.cancelled', { ns: 'workshop' }), { cause: error })
    }
    return send(true)
  }
}

/** The request body of a confirmed draft; an unconfirmed one sends what it sent before. */
export function recallConfirmation(confirmed: boolean): { recallBillingConfirmed?: true } {
  return confirmed ? { recallBillingConfirmed: true } : {}
}
