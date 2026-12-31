import * as React from 'react'
import type { Invoice } from '@/api/types'
import type { useInvoiceCreditContext } from '@/api/useCreditNotes'
import { useCreditDiscount } from '@/components/finance/use-credit-discount'
import { toApiDecimalString } from '@/lib/decimal-input'
import {
  parseCreditQuantity,
  validateCreditQuantity,
  type CreditQuantityValidation,
} from '@/lib/credit-note-quantity'

export type DialogMode = 'FULL' | 'PARTIAL' | 'AMOUNT'

/** What happened to the goods of a collective invoice (AUT-4541). */
export type CreditCause = 'GOODS' | 'BILLING_ERROR'

export type PartialLineState = {
  originalItemId: string
  description: string
  remainingQuantity: string
  quantity: string
  unitPrice: string
  remainingGross: string
  remainingNet?: string
  remainingTax?: string
  originalQuantity?: string
  originalNet?: string
  originalTax?: string
}

/** True when quantities are typed on negative lines only: such a credit would charge the customer, so it is blocked. */
function onlyNegativeLinesSelected(lines: PartialLineState[]): boolean {
  const typed = lines.filter((line) => parseCreditQuantity(toApiDecimalString(line.quantity)) !== null)
  return typed.length > 0 && typed.every((line) => Number(line.remainingNet) < 0)
}

type CreatePayloadInput = {
  mode: DialogMode
  reason: string
  amountLines: Array<{ originalItemId: string; netAmount?: string; quantity?: string }>
  quantityLines: Array<{ originalItemId: string; quantity: string }>
}

/** Request body without the date: amount credits and quantity credits are both `PARTIAL` on the API. */
function buildCreditLinesPayload({ mode, reason, amountLines, quantityLines }: CreatePayloadInput) {
  const lines = mode === 'AMOUNT' ? amountLines : mode === 'PARTIAL' ? quantityLines : undefined
  return { reason: reason.trim(), mode: mode === 'AMOUNT' ? ('PARTIAL' as const) : mode, lines }
}

/** First reason that blocks creating the draft; null when the form may be submitted. */
function submitBlocker(
  reason: string,
  mode: DialogMode,
  selectedCount: number,
  invalidCount: number,
  negativeOnly: boolean,
): SubmitBlocker | null {
  if (!reason.trim()) return 'reason'
  if (mode === 'FULL') return null
  if (mode === 'PARTIAL' && negativeOnly) return 'negativeOnly'
  const [required, fix] = mode === 'AMOUNT' ? (['amountRequired', 'fixAmounts'] as const) : (['partialRequired', 'fixQuantities'] as const)
  if (selectedCount === 0) return required
  return invalidCount > 0 ? fix : null
}

export type SubmitBlocker = 'reason' | 'negativeOnly' | 'partialRequired' | 'fixQuantities' | 'amountRequired' | 'fixAmounts'

/** Which submit blocker is shown inline, plus the refs to move focus to its message. */
function useSubmitGuard(
  open: boolean,
  reason: string,
  mode: DialogMode,
  selectedCount: number,
  invalidCount: number,
  negativeOnly: boolean,
) {
  const [submitError, setSubmitError] = React.useState<SubmitBlocker | null>(null)
  const reasonRef = React.useRef<HTMLInputElement>(null)
  const quantityErrorRef = React.useRef<HTMLParagraphElement>(null)
  React.useEffect(() => {
    if (open) setSubmitError(null)
  }, [open])
  const liveBlocker = submitBlocker(reason, mode, selectedCount, invalidCount, negativeOnly)
  const reasonInvalid = submitError === 'reason' && liveBlocker === 'reason'
  const quantityError = submitError !== 'reason' && liveBlocker === submitError ? liveBlocker : null
  /** True when submitting may go ahead; otherwise shows the blocker inline and focuses it. */
  const check = () => {
    setSubmitError(liveBlocker)
    if (!liveBlocker) return true
    window.setTimeout(() => (liveBlocker === 'reason' ? reasonRef : quantityErrorRef).current?.focus(), 0)
    return false
  }
  return { reasonRef, quantityErrorRef, reasonInvalid, quantityError, check }
}

/** Invoice lines that still have a quantity and a (positive or negative) net left; negative lines are listed too. */
function buildPartialLines(
  items: Invoice['items'],
  remainingLines: NonNullable<ReturnType<typeof useInvoiceCreditContext>['data']>['remainingLines'],
): PartialLineState[] {
  const remainingByItemId = new Map(remainingLines.map((line) => [line.originalItemId, line]))
  return items.flatMap((item): PartialLineState[] => {
    const remaining = remainingByItemId.get(item.id)
    if (!remaining || Number(remaining.remainingQuantity) <= 0 || Number(remaining.remainingNet) === 0) return []
    return [
      {
        originalItemId: item.id,
        description: item.description,
        remainingQuantity: remaining.remainingQuantity,
        quantity: '',
        unitPrice: item.unit_price,
        remainingGross: remaining.remainingGross,
        remainingNet: remaining.remainingNet,
        remainingTax: remaining.remainingTax,
        originalQuantity: remaining.originalQuantity,
        originalNet: remaining.originalNet,
        originalTax: remaining.originalTax,
      },
    ]
  })
}

/** The same part can be on several deliveries of a collective invoice, so its lines name their delivery note. */
function useCreditItems(invoice: Invoice): Invoice['items'] {
  const { items, collective_deliveries: deliveries } = invoice
  return React.useMemo(() => {
    if (!deliveries?.length) return items
    const numbers = new Map(deliveries.map(({ id, number }) => [id, number]))
    return items.map((item) => {
      const number = item.delivery_id ? numbers.get(item.delivery_id) : undefined
      return number ? { ...item, description: `${number}: ${item.description}` } : item
    })
  }, [items, deliveries])
}

/** The cause has no default: a wrong one bills the same goods twice, or never again. */
function useCreditCause(open: boolean, asksCause: boolean) {
  const [cause, setCause] = React.useState<CreditCause | null>(null)
  React.useEffect(() => {
    if (open) setCause(null)
  }, [open])
  const isBillingError = asksCause && cause === 'BILLING_ERROR'
  return {
    asksCause,
    cause,
    setCause,
    isBillingError,
    causeMissing: asksCause && cause === null,
    causePayload: asksCause ? { billingError: isBillingError } : {},
  }
}

/**
 * Which positions or amounts of an invoice are credited, and why. Shared by the draft dialog and
 * the credit note request dialog (AUT-2952).
 */
export function useCreditLinesForm(
  invoice: Invoice,
  open: boolean,
  creditContext: ReturnType<typeof useInvoiceCreditContext>['data'],
  /** Only the draft of a collective invoice says whether the goods stay with the customer. */
  asksCause = false,
) {
  const { causePayload, ...cause } = useCreditCause(open, asksCause)
  const [pickedMode, setMode] = React.useState<DialogMode>('FULL')
  // A billing error always credits the whole rest.
  const mode = cause.isBillingError ? 'FULL' : pickedMode
  const items = useCreditItems(invoice)
  const [reason, setReason] = React.useState('')
  const [partialLines, setPartialLines] = React.useState<PartialLineState[]>([])

  React.useEffect(() => {
    if (!open) return
    setMode('FULL')
    setReason('')
    setPartialLines([])
  }, [invoice.date, open])

  React.useEffect(() => {
    if (!open || mode !== 'PARTIAL' || !creditContext) return

    setPartialLines(buildPartialLines(items, creditContext.remainingLines))
  }, [creditContext, items, mode, open])

  const partialLineErrors = React.useMemo(() => {
    if (mode !== 'PARTIAL') return new Map<string, CreditQuantityValidation>()

    const errors = new Map<string, CreditQuantityValidation>()
    partialLines.forEach((line) => {
      if (!line.quantity.trim()) return
      const error = validateCreditQuantity(line.quantity, line.remainingQuantity)
      if (error) {
        errors.set(line.originalItemId, error)
      }
    })
    return errors
  }, [mode, partialLines])

  const selectedPartialLines = partialLines
    .map((line) => ({
      originalItemId: line.originalItemId,
      quantity: toApiDecimalString(line.quantity),
    }))
    .filter((line) => parseCreditQuantity(line.quantity) !== null)

  const isMarginScheme = invoice.tax_mode === 'MARGIN_SCHEME'
  const amount = useCreditDiscount(invoice.id, open, mode === 'AMOUNT', creditContext, items, isMarginScheme)
  const isAmountMode = mode === 'AMOUNT'
  const guard = useSubmitGuard(
    open,
    reason,
    mode,
    isAmountMode ? amount.selectedCount : selectedPartialLines.length,
    isAmountMode ? amount.errors.size : partialLineErrors.size,
    onlyNegativeLinesSelected(partialLines),
  )

  return {
    ...cause,
    mode,
    setMode,
    reason,
    setReason,
    partialLines,
    setPartialLines,
    partialLineErrors,
    amount,
    guard,
    /** Request body without the credit date. */
    payload: () => ({
      ...buildCreditLinesPayload({ mode, reason, amountLines: amount.apiLines, quantityLines: selectedPartialLines }),
      ...causePayload,
    }),
  }
}

export type CreditLinesForm = ReturnType<typeof useCreditLinesForm>
