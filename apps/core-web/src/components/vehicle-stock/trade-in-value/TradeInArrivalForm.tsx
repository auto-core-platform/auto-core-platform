import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useSaveTradeInArrival, type TradeInFacts } from '@/api/vehicle-sale-trade-in-value'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Textarea } from '@/components/ui/textarea'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format'
import { useTradeInAction } from './use-trade-in-action'

/** Typed mileage, or null while it is not a whole number. */
function toMileage(text: string): number | null {
  const value = Number(text)
  return text.trim() !== '' && Number.isInteger(value) && value >= 0 ? value : null
}

function MileageHint({ agreed, arrival }: { agreed: number | null; arrival: number | null }) {
  const { t } = useTranslation('vehicleStock')
  if (agreed === null || arrival === null || agreed === arrival) return null
  const difference = arrival - agreed
  return (
    <p className="text-sm font-medium text-warning" data-testid="trade-in-mileage-hint">
      {t('tradeInValue.arrival.mileageDifference', {
        difference: `${difference > 0 ? '+' : '−'}${formatNumber(Math.abs(difference))}`,
        agreed: formatNumber(agreed),
      })}
    </p>
  )
}

/** The real values of the car that arrived, compared with the contract. */
export function TradeInArrivalForm({ saleId, tradeIn }: { saleId: string; tradeIn: TradeInFacts }) {
  const { t } = useTranslation('vehicleStock')
  const reasonId = useId()
  const [mileage, setMileage] = useState(tradeIn.arrival_mileage === null ? '' : String(tradeIn.arrival_mileage))
  const [condition, setCondition] = useState(tradeIn.arrival_condition ?? '')
  const save = useSaveTradeInArrival(saleId)
  const arrival = toMileage(mileage)
  const reason = arrival === null ? t('tradeInValue.arrival.mileageMissing') : null

  const { mutateAsync } = save
  const run = useCallback(() => {
    if (arrival === null) return
    mutateAsync({ mileage: arrival, condition })
      .then(() => toast.success(t('tradeInValue.arrival.saved')))
      .catch((error) => toast.error(getErrorMessage(error, t('tradeInValue.saveFailed'))))
  }, [arrival, condition, mutateAsync, t])
  const button = useTradeInAction(saleId, 'arrival', reason === null, run)

  return (
    <section className="space-y-2 border-t pt-3" aria-label={t('tradeInValue.arrival.title')}>
      <h3 className="text-sm font-medium">{t('tradeInValue.arrival.title')}</h3>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('tradeInValue.arrival.mileage')}</span>
        <NumberField kind="integer" className="min-h-11" value={mileage} onValueChange={setMileage} />
      </label>
      <MileageHint agreed={tradeIn.agreed_mileage} arrival={arrival} />
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">{t('tradeInValue.arrival.condition')}</span>
        <Textarea maxLength={500} value={condition} onChange={(event) => setCondition(event.target.value)} />
      </label>
      <RegistryActionButton
        {...button}
        loading={save.isPending}
        className="min-h-11 w-full sm:w-auto"
        aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
      />
      <DisabledReason id={reasonId} reason={reason} />
    </section>
  )
}
