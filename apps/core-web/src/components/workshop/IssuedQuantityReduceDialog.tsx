import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useWorkshopOrderCancelPreview } from '@/api/workshop'
import { ReturnStagedPartDialog } from '@/features/workshop/components/ReturnStagedPartDialog'
import type { IssuedQuantityQuestion } from './useIssuedQuantityReduce'

interface IssuedQuantityReduceDialogProps {
  orderId: string
  question: IssuedQuantityQuestion | null
  isPending: boolean
  onClose: () => void
  onConfirm: (params: { returnLocationId: string }) => Promise<void>
}

/** The bin the server proposes for the newest issue of the line, and why nothing can be returned yet. */
function useIssuedReturn(
  orderId: string,
  { line, returned }: IssuedQuantityQuestion,
  isPending: boolean,
  t: TFunction<'workshop'>,
) {
  // Not while booking: the reloaded order no longer has the pieces this question is about.
  const preview = useWorkshopOrderCancelPreview(orderId, !isPending)
  // An older answer in the cache may name a bin and quantities of before.
  if (!preview.isFetchedAfterMount) return { bin: null, blockedReason: t('statusMenu.dialog.loadingParts') }
  // Without the preview the user still can choose the bin; the server checks the booking.
  if (preview.isError || !preview.data) return { bin: null, blockedReason: null }
  const parts = (preview.data.issuedParts ?? []).filter(
    (part) => part.lineItemId === line.id && part.issueSource !== 'MISSING',
  )
  const returnable = parts.reduce((sum, part) => sum + part.quantity, 0)
  return {
    // The server lists the oldest first and takes the newest back first.
    bin: parts.at(-1)?.resolvedLocation ?? null,
    blockedReason: returnable + 1e-6 < returned ? t('statusMenu.dialog.issuedMissingBooking') : null,
  }
}

/** The row, not its field: focus in a field would open the keyboard of a phone again. */
function focusLineRow(event: Event, lineItemId: string) {
  const row = document.querySelector<HTMLElement>(`[data-line-item-id="${CSS.escape(lineItemId)}"]`)
  if (!row) return
  event.preventDefault()
  row.focus({ preventScroll: true })
}

function OpenQuestion({
  orderId,
  question,
  isPending,
  onClose,
  onConfirm,
}: IssuedQuantityReduceDialogProps & { question: IssuedQuantityQuestion }) {
  const { t } = useTranslation('workshop')
  const { line, issued, quantity, returned } = question
  const { bin, blockedReason } = useIssuedReturn(orderId, question, isPending, t)
  return (
    <ReturnStagedPartDialog
      open
      mode='reduce'
      line={{ ...line, consumedQty: issued, returnLocationId: bin?.id ?? null }}
      reduce={{ quantity, returned, blockedReason }}
      isPending={isPending}
      onClose={onClose}
      onConfirm={onConfirm}
      onCloseAutoFocus={(event) => focusLineRow(event, line.id)}
    />
  )
}

/** AUT-4827: "2 Stk. zurück ins Lager?" when an issued part gets a lower quantity. */
export function IssuedQuantityReduceDialog({ question, ...dialog }: IssuedQuantityReduceDialogProps) {
  if (!question) return null
  return <OpenQuestion {...dialog} question={question} />
}
