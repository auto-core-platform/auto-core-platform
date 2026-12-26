import { useCallback, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useProposeTradeInValue, type TradeInFacts } from '@/api/vehicle-sale-trade-in-value'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { useTradeInAction } from './use-trade-in-action'

const MAX_PHOTOS = 6

function isLower(text: string, current: string): boolean {
  const value = Number(text)
  return /^\d+(\.\d{1,2})?$/.test(text) && value > 0 && value < Number(current)
}

/** "Neuer Wert vereinbart": amount, reason and photos. Stored as a proposal until the customer signs. */
export function TradeInProposalForm({ saleId, tradeIn }: { saleId: string; tradeIn: TradeInFacts }) {
  const { t } = useTranslation('vehicleStock')
  const reasonId = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const [newValue, setNewValue] = useState('')
  const [reason, setReason] = useState('')
  const [photos, setPhotos] = useState<File[]>([])
  const propose = useProposeTradeInValue(saleId)
  const lower = isLower(newValue, tradeIn.value)
  const blocked = !lower
    ? t('tradeInValue.proposal.valueMissing', { value: formatCurrency(tradeIn.value) })
    : reason.trim() === ''
      ? t('tradeInValue.proposal.reasonMissing')
      : null

  const { mutateAsync } = propose
  const run = useCallback(() => {
    mutateAsync({ newValue, reason: reason.trim(), photos })
      .then(() => {
        setNewValue('')
        setReason('')
        setPhotos([])
        toast.success(t('tradeInValue.proposal.saved'))
      })
      .catch((error) => toast.error(getErrorMessage(error, t('tradeInValue.saveFailed'))))
  }, [mutateAsync, newValue, reason, photos, t])
  const button = useTradeInAction(saleId, 'propose', blocked === null, run)

  return (
    <section className="space-y-2 border-t pt-3" aria-label={t('tradeInValue.proposal.title')}>
      <h3 className="text-sm font-medium">{t('tradeInValue.proposal.title')}</h3>
      <label className="block space-y-1 text-sm">
        <span className={`text-muted-foreground ${REQUIRED_LABEL_CLASS}`}>{t('tradeInValue.proposal.value')}</span>
        <NumberField kind="amount" className="min-h-11" aria-required value={newValue} onValueChange={setNewValue} />
      </label>
      <label className="block space-y-1 text-sm">
        <span className={`text-muted-foreground ${REQUIRED_LABEL_CLASS}`}>{t('tradeInValue.proposal.reason')}</span>
        <Textarea aria-required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept="image/jpeg,image/png"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('tradeInValue.proposal.photos')}
        onChange={(event) => {
          setPhotos(Array.from(event.target.files ?? []).slice(0, MAX_PHOTOS))
          event.target.value = ''
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          data-action-exempt="ui-state"
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => fileInput.current?.click()}
        >
          {t('tradeInValue.proposal.photos')}
        </Button>
        {photos.length > 0 ? (
          <span className="text-sm text-muted-foreground">{t('tradeInValue.photoCount', { count: photos.length })}</span>
        ) : null}
      </div>
      <RegistryActionButton
        {...button}
        loading={propose.isPending}
        className="min-h-11 w-full sm:w-auto"
        aria-describedby={disabledReasonDescribedBy(reasonId, blocked)}
      />
      <DisabledReason id={reasonId} reason={blocked} />
    </section>
  )
}
