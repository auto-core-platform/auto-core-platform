import { useCallback, useState } from 'react'
import type { SalesOrder } from '@/api/types'
import { flushOrderEdits } from './sales-order-edit-flush'

/** Invoice hand-off of the detail page: pending line edits reach the server first. */
export function useSalesOrderInvoiceAfterSave(createInvoice: (order: SalesOrder, partial?: boolean) => void) {
  const [editorBlocked, setEditorBlocked] = useState(false)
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
  return { editorBlocked, setEditorBlocked, createInvoiceAfterSave, createPartialInvoiceAfterSave }
}
