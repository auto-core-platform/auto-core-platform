import { useEffect, useRef, useState } from 'react'
import type { UseFieldArrayReturn, UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { SalesOrderItem } from '@/api/types'
import { toastSuccessWithUndo } from '@/lib/toast-actions'
import type { SalesOrderForm, SalesOrderItemForm } from './sales-order-form'

export type SalesOrderLineUndo = {
  storedItems: Record<string, SalesOrderItem>
  /** True while the stored order still has this line; a line a save has dropped comes back as a new one. */
  keepsLineId: (lineId: string) => boolean
}

type Lines = Pick<UseFieldArrayReturn<SalesOrderForm, 'items'>, 'fields' | 'insert' | 'remove'>

/** Removed lines in document order; `index` is where each one goes back into the current lines. */
type Removed = { index: number; line: SalesOrderItemForm }

function noteRemoved(removed: Removed[], index: number, line: SalesOrderItemForm): Removed {
  const after = removed.findIndex((entry) => entry.index > index)
  const at = after < 0 ? removed.length : after
  removed.slice(at).forEach((entry) => (entry.index -= 1))
  const entry = { index, line }
  removed.splice(at, 0, entry)
  return entry
}

/** Takes the entry out of the list and returns the index its line goes to. */
function takeRemoved(removed: Removed[], entry: Removed, length: number) {
  const at = removed.indexOf(entry)
  removed.slice(at + 1).forEach((later) => (later.index += 1))
  removed.splice(at, 1)
  return Math.min(entry.index, length)
}

/**
 * Removing a line of a stored order: picked parts ask first, every removal offers "Undo" for a few seconds.
 * A line with parts on order keeps its own question and has no undo, because the answer is sent at once.
 */
export function useSalesOrderLineUndo(
  form: UseFormReturn<SalesOrderForm>,
  lines: Lines,
  undo: SalesOrderLineUndo | undefined,
  onOrder: { isOnOrder: (lineId: string) => boolean; remove: (lineId: string, proceed: () => void) => void },
) {
  const { t } = useTranslation('sales')
  const [pending, setPending] = useState<{ key: string; picked: number } | null>(null)
  const removedRef = useRef<Removed[]>([])
  const toastsRef = useRef(new Set<string | number>())
  const linesRef = useRef(lines)
  useEffect(() => {
    linesRef.current = lines
  })
  useEffect(() => {
    const toasts = toastsRef.current
    return () => toasts.forEach((id) => toast.dismiss(id))
  }, [])

  const restore = (entry: Removed) => {
    if (!removedRef.current.includes(entry)) return
    const { order_item_id: lineId, ...line } = entry.line
    const index = takeRemoved(removedRef.current, entry, form.getValues('items').length)
    const kept = lineId && undo?.keepsLineId(lineId)
    linesRef.current.insert(index, kept ? entry.line : line, { shouldFocus: false })
  }

  const drop = (key: string) => {
    const index = linesRef.current.fields.findIndex((field) => field.id === key)
    if (index < 0) return
    const line = { ...form.getValues(`items.${index}`) }
    const lineId = line.order_item_id ?? ''
    if (!undo || onOrder.isOnOrder(lineId)) {
      onOrder.remove(lineId, () => linesRef.current.remove(index))
      return
    }
    const entry = noteRemoved(removedRef.current, index, line)
    linesRef.current.remove(index)
    toastsRef.current.add(
      toastSuccessWithUndo(t('orders.detail.lineRemoved'), t('orders.detail.undoRemove'), () => restore(entry)),
    )
  }

  const remove = (index: number) => {
    const key = linesRef.current.fields[index]?.id
    if (!key) return
    const lineId = form.getValues(`items.${index}.order_item_id`) ?? ''
    const picked = Number(undo?.storedItems[lineId]?.picked_quantity ?? 0)
    if (picked > 0) setPending({ key, picked })
    else drop(key)
  }

  return {
    remove,
    pickedDialog: {
      picked: pending?.picked ?? 0,
      onClose: () => setPending(null),
      onConfirm: () => {
        if (!pending) return
        setPending(null)
        drop(pending.key)
      },
    },
  }
}
