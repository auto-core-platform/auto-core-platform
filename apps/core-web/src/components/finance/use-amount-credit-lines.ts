import * as React from 'react'

import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import type { InvoiceItem } from '@/api/types'
import {
  sumAmountPreview,
  toAmountApiLines,
  toQuantityApiLines,
  validateAmountRow,
  type AmountCreditLine,
  type AmountValidation,
} from '@/lib/credit-note-net-amount'
import { roundMoney } from '@/lib/money'

/**
 * On a margin-scheme invoice a trade-in line leaves less to credit than the vehicle line shows; its net is
 * the gross amount, so the rest of the invoice caps each line.
 */
function capAtInvoiceRest(lines: AmountCreditLine[], context: InvoiceCreditContextResponseDto): AmountCreditLine[] {
  const rest = roundMoney(context.remainingLines.reduce((sum, line) => sum + Number(line.remainingNet), 0))
  return lines.flatMap((line) => {
    if (Number(line.remainingNet) <= rest) return [line]
    return rest > 0 ? [{ ...line, remainingNet: rest.toFixed(2), remainingGross: rest.toFixed(2) }] : []
  })
}

function buildLines(
  items: readonly InvoiceItem[],
  context: InvoiceCreditContextResponseDto,
): AmountCreditLine[] {
  const remainingById = new Map(context.remainingLines.map((line) => [line.originalItemId, line]))
  return items.flatMap((item) => {
    const remaining = remainingById.get(item.id)
    if (!remaining || Number(remaining.remainingQuantity) <= 0 || Number(remaining.remainingNet) <= 0) return []
    return [{ ...remaining, description: item.description, taxRate: Number(item.tax_rate), value: '', quantity: '' }]
  })
}

/** Rows of the price-reduction table (net reduction or returned quantity per line) and what they send and preview. */
export function useAmountCreditLines(
  open: boolean,
  enabled: boolean,
  context: InvoiceCreditContextResponseDto | undefined,
  items: readonly InvoiceItem[],
  marginScheme: boolean,
) {
  const [lines, setLines] = React.useState<AmountCreditLine[]>([])

  React.useEffect(() => {
    if (!open) return
    setLines([])
  }, [open])

  React.useEffect(() => {
    if (!open || !enabled || !context) return
    const built = buildLines(items, context)
    setLines(marginScheme ? capAtInvoiceRest(built, context) : built)
  }, [context, enabled, items, marginScheme, open])

  const errors = React.useMemo(() => {
    const result = new Map<string, AmountValidation>()
    if (!enabled) return result
    lines.forEach((line) => {
      const error = validateAmountRow(line)
      if (error) result.set(line.originalItemId, error)
    })
    return result
  }, [enabled, lines])

  const apiLines = React.useMemo(() => toAmountApiLines(lines), [lines])
  const quantityLines = React.useMemo(() => toQuantityApiLines(lines), [lines])
  const previewGross = React.useMemo(() => sumAmountPreview(lines), [lines])

  return {
    lines,
    setLines,
    errors,
    apiLines: [...quantityLines, ...apiLines],
    quantityLines,
    selectedCount: apiLines.length + quantityLines.length + errors.size,
    previewGross,
  }
}
