import type { SalesOrder } from '@/api/types'

type Flush = () => Promise<boolean>

/** What an editor tells about input the server does not have yet. */
type UnsavedInput = { hasUnsaved: () => boolean; savedOrder: () => Promise<SalesOrder> }

const editors = new Map<string, { flush: Flush; input?: UnsavedInput }>()

/** The open line editor of an order registers how to save its pending edits (header button and Cmd+K both need it). */
export function registerOrderFlush(orderId: string, flush: Flush, input?: UnsavedInput): () => void {
  const editor = { flush, input }
  editors.set(orderId, editor)
  return () => {
    if (editors.get(orderId) === editor) editors.delete(orderId)
  }
}

/** True when the order may go on (no editor open, or its edits are saved); false when saving did not work. */
export async function flushOrderEdits(orderId: string): Promise<boolean> {
  const editor = editors.get(orderId)
  return editor ? editor.flush() : true
}

/**
 * Set while the open editor holds unsaved input: saves it and answers with the saved order, or null when saving
 * did not work. Whatever is asked about the lines has to be asked from that order (AUT-3378).
 */
export function saveOfUnsavedOrder(orderId: string): (() => Promise<SalesOrder | null>) | null {
  const input = editors.get(orderId)?.input
  if (!input?.hasUnsaved()) return null
  return async () => ((await flushOrderEdits(orderId)) ? input.savedOrder() : null)
}
