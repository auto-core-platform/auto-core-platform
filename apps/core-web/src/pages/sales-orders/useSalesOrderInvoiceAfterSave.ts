import { useCallback, useRef, useState } from 'react'
import type { SalesOrder } from '@/api/types'
import type { SalesOrderEditorFlush } from './SalesOrderLinesEditor'

/** Invoice hand-off of the detail page: pending line edits reach the server first. */
export function useSalesOrderInvoiceAfterSave(createInvoice: (order: SalesOrder) => void) {
  const flushRef = useRef<SalesOrderEditorFlush | null>(null)
  const [editorBlocked, setEditorBlocked] = useState(false)
  const createInvoiceAfterSave = useCallback(
    async (target: SalesOrder) => {
      const flush = flushRef.current
      if (flush && !(await flush())) return
      createInvoice(target)
    },
    [createInvoice],
  )
  return { flushRef, editorBlocked, setEditorBlocked, createInvoiceAfterSave }
}
