import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import type { InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import { toastSuccessWithUndo } from '@/lib/toast-actions'

interface LineEditor {
  items: InvoiceEditorItem[]
  removeItem: (index: number) => void
  restoreItem: (item: InvoiceEditorItem, index: number) => void
}

/** Removes a draft line (ADR-0036 R3) and offers an undo toast that restores it at its old position. */
export function useRemoveInvoiceLineWithUndo(editor: LineEditor) {
  const { t } = useTranslation('sales')
  const { items, removeItem, restoreItem } = editor

  return useCallback(
    (index: number) => {
      const removed = items[index]
      if (!removed || items.length <= 1) return
      removeItem(index)
      toastSuccessWithUndo(
        t('invoiceEditor.lineItemsTable.lineRemoved'),
        t('invoiceEditor.lineItemsTable.undoRemoveLine'),
        () => restoreItem(removed, index),
      )
    },
    [items, removeItem, restoreItem, t],
  )
}
