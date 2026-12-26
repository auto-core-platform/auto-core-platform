import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { useAnswerCancellation, type PartCancellation } from '@/api/part-cancellations'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { BilledGoodsComplaintDialog, useBilledGoodsComplaint } from '@/pages/purchase-orders/BilledGoodsComplaint'
import { parseEuroInput } from '@/lib/euro-input'
import { useCancellationTexts } from './use-cancellation-texts'

/** Empty means no costs; anything unreadable or negative is refused. */
function readCost(raw: string): number | undefined | null {
  if (!raw.trim()) return undefined
  const value = parseEuroInput(raw)
  return value !== null && value >= 0 ? value : null
}

/** Step two: what the supplier said, with their costs as a note. Nothing is charged to the customer. */
export function AnswerCancellationForm({ entry, answer, onDone }: {
  entry: PartCancellation
  answer: 'CONFIRMED' | 'REFUSED'
  onDone: () => void
}) {
  const { t } = useCancellationTexts()
  const [cost, setCost] = useState('')
  const [note, setNote] = useState('')
  const save = useAnswerCancellation()
  const complaint = useBilledGoodsComplaint()
  const amount = readCost(cost)
  const reason = amount === null ? t('partCancellation.costInvalid') : null

  const send = (complaintForBilledGoods?: boolean) => {
    save.mutate(
      {
        id: entry.purchaseOrderItemId,
        answer,
        costAmount: amount ?? undefined,
        costNote: note.trim() || undefined,
        complaintForBilledGoods,
      },
      {
        onSuccess: onDone,
        onError: (error) => {
          if (complaint.offer(error, () => send(true))) return
          toast.error(getErrorMessage(error, t('partCancellation.saveFailed')))
        },
      },
    )
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    send()
  }

  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      {answer === 'REFUSED' ? <p className="text-sm">{t('partCancellation.becomesStock')}</p> : null}
      <div className="space-y-1">
        <Label htmlFor="cancellation-cost">{t('partCancellation.cost')}</Label>
        <Input id="cancellation-cost" inputMode="decimal" className="min-h-11" value={cost} onChange={(event) => setCost(event.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="cancellation-cost-note">{t('partCancellation.costNote')}</Label>
        <Input id="cancellation-cost-note" maxLength={500} className="min-h-11" value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onDone}>
          {t('partCancellation.back')}
        </Button>
        <div className="flex flex-col items-stretch gap-1 sm:items-end">
          <Button type="submit" className="min-h-11" disabled={Boolean(reason) || save.isPending} aria-describedby={disabledReasonDescribedBy('cancellation-answer-reason', reason)}>
            {t('partCancellation.save')}
          </Button>
          <DisabledReason id="cancellation-answer-reason" reason={reason} />
        </div>
      </DialogFooter>
      <BilledGoodsComplaintDialog complaint={complaint} />
    </form>
  )
}
