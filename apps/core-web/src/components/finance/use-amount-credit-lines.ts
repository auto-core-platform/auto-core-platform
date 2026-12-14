import * as React from 'react'

import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import type { InvoiceItem } from '@/api/types'
import {
  sumAmountPreview,
  toAmountApiLines,
  validateNetAmount,
  type AmountCreditLine,
  type AmountCreditUnit,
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
    return [
      {
        originalItemId: item.id,
        description: item.description,
        taxRate: Number(item.tax_rate),
        remainingNet: remaining.remainingNet,
        remainingTax: remaining.remainingTax,
        remainingGross: remaining.remainingGross,
        value: '',
      },
    ]
  })
}

/** State of the amount-credit table (price reduction per line, in euros or percent) and what it sends and previews. */
export function useAmountCreditLines(
  open: boolean,
  enabled: boolean,
  context: InvoiceCreditContextResponseDto | undefined,
  items: readonly InvoiceItem[],
) {
  const [unit, setUnit] = React.useState<AmountCreditUnit>('EUR')
  const [lines, setLines] = React.useState<AmountCreditLine[]>([])

  React.useEffect(() => {
    if (!open) return
    setUnit('EUR')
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
      if (!line.value.trim()) return
      const error = validateNetAmount(line, unit)
      if (error) result.set(line.originalItemId, error)
    })
    return result
  }, [enabled, lines, unit])

  const apiLines = React.useMemo(() => toAmountApiLines(lines, unit), [lines, unit])
  const previewGross = React.useMemo(() => sumAmountPreview(lines, unit), [lines, unit])
  const changeUnit = (next: AmountCreditUnit) => {
    setUnit(next)
    setLines((current) => current.map((line) => ({ ...line, value: '' })))
  }

  return { unit, changeUnit, lines, setLines, errors, apiLines, selectedCount: apiLines.length + errors.size, previewGross }
}
