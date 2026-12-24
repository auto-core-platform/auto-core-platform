import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { DateField } from '@/components/ui/date-field'
import { WorkshopOrderPicker } from '@/components/workshop/WorkshopOrderPicker'

export type TransferContextDraft = {
  note: string
  neededBy: string
  workshopOrderId: string
}

export const EMPTY_TRANSFER_CONTEXT: TransferContextDraft = { note: '', neededBy: '', workshopOrderId: '' }

/** Optional request context: why, until when, and for which workshop order. */
export function TransferContextFields({
  value,
  onChange,
  presetOrder,
}: {
  value: TransferContextDraft
  onChange: (patch: Partial<TransferContextDraft>) => void
  /** Number of a prefilled workshop order, shown while the picker has not loaded it. */
  presetOrder?: { id: string; number: string }
}) {
  const { t } = useTranslation(['inventory'])
  return (
    <div data-testid="transfer-context-fields" className="mt-4 grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor="transfer-needed-by">{t('inventory:stockTransfers.create.neededBy')}</Label>
        <DateField
          id="transfer-needed-by"
          className="min-h-11"
          value={value.neededBy}
          onChange={(neededBy) => onChange({ neededBy })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="transfer-workshop-order">{t('inventory:stockTransfers.create.workshopOrder')}</Label>
        <WorkshopOrderPicker
          id="transfer-workshop-order"
          value={value.workshopOrderId}
          fallbackLabel={presetOrder?.id === value.workshopOrderId ? presetOrder.number : undefined}
          onChange={(workshopOrderId) => onChange({ workshopOrderId })}
        />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="transfer-note">{t('inventory:stockTransfers.create.note')}</Label>
        <Textarea
          id="transfer-note"
          rows={2}
          maxLength={500}
          value={value.note}
          placeholder={t('inventory:stockTransfers.create.notePlaceholder')}
          onChange={(event) => onChange({ note: event.target.value })}
        />
      </div>
    </div>
  )
}

/** Only filled fields travel in the request. */
export function contextPayload(context: TransferContextDraft) {
  const note = context.note.trim()
  return {
    ...(note ? { note } : {}),
    ...(context.neededBy ? { neededBy: context.neededBy } : {}),
    ...(context.workshopOrderId ? { workshopOrderId: context.workshopOrderId } : {}),
  }
}
