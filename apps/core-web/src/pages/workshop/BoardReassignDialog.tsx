import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReassignBoard, type ReassignBoardMove, type ReassignBoardPreview } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Spinner } from '@/components/ui/spinner'
import { TitledDialog } from '@/components/ui/titled-dialog'
import { formatDate, formatQuantityLocalized } from '@/lib/format'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { toastSuccessWithUndo } from '@/lib/toast-actions'
import { cn } from '@/lib/utils'
import {
  buildReassignMoves,
  chosenMechanicId,
  reassignFailure,
  reverseReassignMoves,
  type ReassignChoices,
  type ReassignFailure,
} from './board-reassign'

type Order = ReassignBoardPreview['orders'][number]
type Candidate = ReassignBoardPreview['candidates'][number]

function useCandidateLabel() {
  const { t, i18n } = useTranslation('workshop')
  return (candidate: Candidate) => {
    if (!candidate.present) return t('board.bulkReassign.optionAbsent', { name: candidate.name })
    if (candidate.freeHours === null) return candidate.name
    const hours = formatQuantityLocalized(candidate.freeHours, i18n.language)
    return t('board.bulkReassign.optionFree', { name: candidate.name, hours })
  }
}

function ReassignRow({
  order,
  candidates,
  value,
  failed,
  onChange,
}: {
  order: Order
  candidates: Candidate[]
  value: string
  failed: boolean
  onChange: (value: string) => void
}) {
  const { t, i18n } = useTranslation('workshop')
  const candidateLabel = useCandidateLabel()
  const details = [
    order.plate,
    order.scheduledStartAt ? formatDate(order.scheduledStartAt) : null,
    t('board.bulkReassign.hours', { hours: formatQuantityLocalized(order.hours, i18n.language) }),
  ].filter(Boolean)
  return (
    <li
      data-testid="board-reassign-row"
      className={cn('space-y-1 rounded-md border p-2', failed ? 'border-destructive' : 'border-border')}
    >
      <p className="text-sm font-semibold">{order.orderNumber}</p>
      <p className="text-xs text-muted-foreground">{details.join(' · ')}</p>
      {order.runningTime && <p className="text-xs text-destructive">{t('board.bulkReassign.runningTime')}</p>}
      <select
        aria-label={t('board.bulkReassign.targetAria', { orderNumber: order.orderNumber })}
        className={cn('min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm', mobileNativeSelectClass)}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{t('board.bulkReassign.keep')}</option>
        {candidates.map((candidate) => (
          <option key={candidate.id} value={candidate.id}>
            {candidateLabel(candidate)}
          </option>
        ))}
      </select>
    </li>
  )
}

/** Saves all moves at once and offers one undo for all of them. */
function useReassignSubmit(orders: Order[], onSaved: () => void) {
  const { t } = useTranslation('workshop')
  const { mutateAsync, isPending } = useReassignBoard()
  // Kept as text: the list reloads after a failure and may no longer hold the failing order.
  const [failure, setFailure] = React.useState<ReassignFailure | null>(null)

  const submit = (moves: ReassignBoardMove[]) => {
    const orderNumbers = new Map(orders.map((order) => [order.orderId, order.orderNumber]))
    const undo = () => {
      mutateAsync(reverseReassignMoves(moves))
        .then(() => toast.success(t('board.bulkReassign.undone')))
        .catch((error: unknown) => toast.error(reassignFailure(t, error, orderNumbers).message))
    }
    setFailure(null)
    mutateAsync(moves)
      .then(() => {
        onSaved()
        toastSuccessWithUndo(t('board.bulkReassign.done', { count: moves.length }), t('board.undoMove'), undo)
      })
      .catch((error: unknown) => setFailure(reassignFailure(t, error, orderNumbers)))
  }

  return { submit, isPending, failure }
}

export function BoardReassignDialog({
  mechanicId,
  preview,
  onClose,
}: {
  mechanicId: string
  preview: ReassignBoardPreview
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const [choices, setChoices] = React.useState<ReassignChoices>({})
  const { submit, isPending, failure } = useReassignSubmit(preview.orders, onClose)
  const reasonId = React.useId()
  const moves = buildReassignMoves(preview, mechanicId, choices)
  const reason = moves.length === 0 ? t('board.bulkReassign.noneChosen') : null

  return (
    <TitledDialog open onClose={onClose} title={t('board.bulkReassign.title', { name: preview.mechanicName })}>
      <div data-testid="board-reassign-dialog" className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {t('board.bulkReassign.absentUntil', { date: formatDate(preview.leaveUntil) })}
        </p>
        {preview.orders.length === 0 && <p className="text-sm">{t('board.bulkReassign.empty')}</p>}
        <ul className="max-h-[50vh] space-y-2 overflow-y-auto">
          {preview.orders.map((order) => (
            <ReassignRow
              key={order.orderId}
              order={order}
              candidates={preview.candidates}
              value={chosenMechanicId(order, choices)}
              failed={order.orderId === failure?.orderId}
              onChange={(value) => setChoices((current) => ({ ...current, [order.orderId]: value }))}
            />
          ))}
        </ul>
        {failure && (
          <p role="alert" className="text-sm text-destructive">
            {failure.message} {t('board.bulkReassign.nothingSaved')}
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t('board.handover.cancel')}
          </Button>
          <div className="flex flex-col gap-1">
            <Button
              type="button"
              className="min-h-11"
              disabled={reason !== null || isPending}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
              onClick={() => submit(moves)}
            >
              {isPending && <Spinner className="mr-2 size-4" />}
              {t('board.bulkReassign.confirm', { count: moves.length })}
            </Button>
            <DisabledReason id={reasonId} reason={reason} />
          </div>
        </DialogFooter>
      </div>
    </TitledDialog>
  )
}
