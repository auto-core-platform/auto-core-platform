import { useCallback, useState } from 'react'
import type { SalesOrder } from '@/api/types'
import { flushOrderEdits } from './sales-order-edit-flush'
import type { LinesBlock } from './SalesOrderLinesEditor'

/** Invoice hand-off of the detail page: pending line edits reach the server first. */
export function useSalesOrderInvoiceAfterSave(createInvoice: (order: SalesOrder, partial?: boolean) => void) {
  const [linesBlock, setLinesBlock] = useState<LinesBlock | null>(null)
  const createInvoiceAfterSave = useCallback(
    async (target: SalesOrder) => {
      if (!(await flushOrderEdits(target.id))) return
      createInvoice(target)
    },
    [createInvoice],
  )
  const createPartialInvoiceAfterSave = useCallback(
    async (target: SalesOrder) => {
      if (!(await flushOrderEdits(target.id))) return
      createInvoice(target, true)
    },
    [createInvoice],
  )
  return { linesBlock, setLinesBlock, createInvoiceAfterSave, createPartialInvoiceAfterSave }
}
