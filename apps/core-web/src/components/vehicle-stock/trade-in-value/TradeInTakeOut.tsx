import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useTakeOutTradeIn } from '@/api/vehicle-sale-trade-in-value'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import type { TradeInApplyHooks } from './TradeInSignature'
import { useTradeInAction } from './use-trade-in-action'

/** No agreement: the trade-in leaves the invoiced sale and the customer owes the full amount. */
export function TradeInTakeOut({ saleId, beforeApply, onApplied }: { saleId: string } & TradeInApplyHooks) {
  const { t } = useTranslation('vehicleStock')
  const reasonId = useId()
  const [reason, setReason] = useState('')
  const takeOut = useTakeOutTradeIn(saleId)
  const blocked = reason.trim() === '' ? t('tradeInValue.takeOut.reasonMissing') : null

  const { mutateAsync } = takeOut
  const run = useCallback(() => {
    beforeApply()
      .then(() => mutateAsync(reason.trim()))
      .then(async () => {
        toast.success(t('tradeInValue.takeOut.done'))
        await onApplied()
      })
      .catch((error) => toast.error(getErrorMessage(error, t('tradeInValue.saveFailed'))))
  }, [beforeApply, mutateAsync, onApplied, reason, t])
  const button = useTradeInAction(saleId, 'takeOut', blocked === null && !takeOut.isPending, run)

  return (
    <section className="space-y-2 border-t pt-3" aria-label={t('tradeInValue.takeOut.title')}>
      <h3 className="text-sm font-medium">{t('tradeInValue.takeOut.title')}</h3>
      <label className="block space-y-1 text-sm">
        <span className={`text-muted-foreground ${REQUIRED_LABEL_CLASS}`}>{t('tradeInValue.takeOut.reason')}</span>
        <Textarea aria-required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      <RegistryActionButton
        {...button}
        loading={takeOut.isPending}
        className="min-h-11 w-full sm:w-auto"
        aria-describedby={disabledReasonDescribedBy(reasonId, blocked)}
      />
      <DisabledReason id={reasonId} reason={blocked} />
    </section>
  )
}
