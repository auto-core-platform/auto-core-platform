import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useDownPayments, type DownPaymentSource } from '@/api/down-payments'
import type { components } from '@/api/generated/openapi'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'
import { formatCurrency } from '@/lib/format'
import { ChoiceField } from '@/pages/vehicle-stock/deposit-fields'

type Resolution = NonNullable<components['schemas']['CancelSalesOrderDto']['down_payment_resolution']>

const RESOLUTIONS: Resolution[] = ['PAY_BACK', 'KEEP_AS_CREDIT']

/** The refusal that means the dialog's down payments are out of date. */
export const DOWN_PAYMENT_STALE_CODE = 'DOWN_PAYMENT_RESOLUTION_REQUIRED'

/**
 * The down payment part of a cancel dialog (AUT-4689): open down payment invoices are credited with the
 * cancellation; money already received needs the decision whether it is paid back or kept as credit.
 */
export function useDownPaymentCancel(source: DownPaymentSource) {
  const { t } = useTranslation('sales')
  const { t: tCommon } = useTranslation('common')
  // Used by the vehicle sale too, whose route does not load `sales` (AUT-4730).
  const texts = useLazyNamespaceBundleReady(['sales'])
  const access = useAccess()
  const [resolution, setResolution] = useState<Resolution | null>(null)
  const { data, refetch } = useDownPayments(source, true)
  const open = (data ?? []).filter((item) => item.status === 'OPEN' || item.status === 'PAID')
  const received = open.reduce((sum, item) => sum + Number(item.received), 0)
  const asks = received > 0

  const blockedReason = () => {
    if (texts.status !== 'ready') return tCommon('shell.loading')
    if (open.length > 0 && !can(access, 'credit_note.finalize')) return t('downPayments.cancel.notAllowed')
    return asks && !resolution ? t('downPayments.cancel.choose') : null
  }

  const choice = () =>
    asks ? (
      <div data-testid="cancel-down-payment">
        <ChoiceField
          name="down-payment-resolution"
          legend={t('downPayments.cancel.legend', { amount: formatCurrency(received) })}
          options={RESOLUTIONS.map((value) => ({ value, label: t(`downPayments.cancel.options.${value}`) }))}
          value={resolution}
          onChange={setResolution}
        />
      </div>
    ) : null

  const field = () => {
    if (texts.status === 'failed') return <LocaleBundleLoadFailed onRetry={texts.retry} />
    return texts.status === 'ready' ? choice() : null
  }

  return {
    blockedReason: blockedReason(),
    answer: asks && resolution ? { down_payment_resolution: resolution } : {},
    reload: refetch,
    field: field(),
  }
}
