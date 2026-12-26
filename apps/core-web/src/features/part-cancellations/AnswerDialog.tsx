import { useState } from 'react'
import { toast } from 'sonner'
import { useAnswerPartCancellation, type PartCancellationEntry } from '@/api/part-cancellations'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RunActionButton } from '@/features/actions/RunActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { parseEuroInput } from '@/lib/euro-input'
import { usePartCancelTexts } from './use-part-cancel-texts'

export type SupplierAnswer = 'CONFIRMED' | 'REJECTED'

function AnswerForm({ itemId, answer, onDone }: { itemId: string; answer: SupplierAnswer; onDone: () => void }) {
  const { t, actions } = usePartCancelTexts()
  const save = useAnswerPartCancellation()
  const [cost, setCost] = useState('')
  const [note, setNote] = useState('')
  const costAmount = cost.trim() ? parseEuroInput(cost) : undefined
  const reason = costAmount === null ? t('partCancel.costInvalid') : null

  const submit = () => {
    save.mutate(
      { id: itemId, answer, costAmount: costAmount ?? undefined, costNote: note.trim() || undefined },
      {
        onSuccess: () => {
          toast.success(t(`partCancel.answered.${answer}`))
          onDone()
        },
        onError: (error) => toast.error(getErrorMessage(error, t('partCancel.saveFailed'))),
      },
    )
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="part-cancel-cost">{t('partCancel.cost')}</Label>
        <Input id="part-cancel-cost" inputMode="decimal" className="min-h-11" value={cost} onChange={(event) => setCost(event.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="part-cancel-note">{t('partCancel.note')}</Label>
        <Input id="part-cancel-note" maxLength={500} className="min-h-11" value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      <DialogFooter>
        <div className="flex flex-col items-stretch gap-1 sm:items-end">
          <RunActionButton
            action={actions.saveAnswer}
            variant="default"
            enabled={!reason && !save.isPending}
            aria-describedby={disabledReasonDescribedBy('part-cancel-answer-reason', reason)}
            onRun={submit}
          />
          <DisabledReason id="part-cancel-answer-reason" reason={reason} />
        </div>
      </DialogFooter>
    </div>
  )
}

/** Step two: the supplier confirmed or declined, with an optional cost note (nothing is charged automatically). */
export function AnswerDialog({
  pending,
  onClose,
}: {
  pending: { entry: PartCancellationEntry; answer: SupplierAnswer } | null
  onClose: () => void
}) {
  const { t } = usePartCancelTexts()
  const itemId = pending?.entry.purchaseOrderItemId
  if (!pending || !itemId) return null
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(`partCancel.answerTitle.${pending.answer}`)}</DialogTitle>
        </DialogHeader>
        <p className="break-words text-sm">{pending.entry.quantity} × {pending.entry.partLabel} · {pending.entry.supplierName}</p>
        <AnswerForm itemId={itemId} answer={pending.answer} onDone={onClose} />
      </DialogContent>
    </Dialog>
  )
}
