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
) {
  const [lines, setLines] = React.useState<AmountCreditLine[]>([])

  React.useEffect(() => {
    if (!open) return
    setLines([])
  }, [open])

  React.useEffect(() => {
    if (!open || !enabled || !context) return
    setLines(buildLines(items, context))
  }, [context, enabled, items, open])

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
