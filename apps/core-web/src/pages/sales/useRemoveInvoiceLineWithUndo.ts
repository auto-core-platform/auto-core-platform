import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'

import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import { toastSuccessWithUndo } from '@/lib/toast-actions'

interface LineEditor {
  items: InvoiceEditorItem[]
  removeItem: (index: number) => void
  restoreItem: (item: InvoiceEditorItem, index: number) => void
}

/**
 * Removes a draft line (ADR-0036 R3) and offers an undo toast that restores it at its old position.
 * `hasPendingUndo` is true while a toast is open: the page holds back the autosave then, so the
 * server still has the line (with its discount terms) when Undo is clicked.
 */
export function useRemoveInvoiceLineWithUndo(editor: LineEditor) {
  const { t } = useTranslation('sales')
  const { items, removeItem, restoreItem } = editor
  const [pendingUndos, setPendingUndos] = useState(0)
  const toastIdsRef = useRef<Array<string | number>>([])
  const undoEndersRef = useRef<Array<() => void>>([])

  // Leaving the editor ends the undo option: the toast would restore into a page that is gone.
  useEffect(
    () => () => {
      for (const id of toastIdsRef.current) toast.dismiss(id)
    },
    [],
  )

  const removeItemWithUndo = useCallback(
    (index: number) => {
      const removed = items[index]
      if (!removed || items.length <= 1) return
      removeItem(index)
      setPendingUndos((count) => count + 1)
      let closed = false
      let ended = false
      // sonner reports a timeout or a dismiss, but not a click on the action button.
      const close = () => {
        if (closed) return
        closed = true
        setPendingUndos((count) => Math.max(0, count - 1))
      }
      const toastId = toastSuccessWithUndo(
        t('invoiceEditor.lineItemsTable.lineRemoved'),
        t('invoiceEditor.lineItemsTable.undoRemoveLine'),
        () => {
          // The toast can still be clicked while it fades out.
          if (ended) return
          restoreItem(removed, index)
          close()
        },
        undefined,
        close,
      )
      toastIdsRef.current.push(toastId)
      undoEndersRef.current.push(() => {
        ended = true
        toast.dismiss(toastId)
        close()
      })
    },
    [items, removeItem, restoreItem, t],
  )

  /** Ends every open undo option: call before the removal is saved on purpose. */
  const endUndos = useCallback(() => {
    for (const end of undoEndersRef.current.splice(0)) end()
  }, [])

  return { removeItemWithUndo, endUndos, hasPendingUndo: pendingUndos > 0 }
}
