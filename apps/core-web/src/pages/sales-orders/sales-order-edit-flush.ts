type Flush = () => Promise<boolean>

const flushers = new Map<string, Flush>()

/** The open line editor of an order registers how to save its pending edits (header button and Cmd+K both need it). */
export function registerOrderFlush(orderId: string, flush: Flush): () => void {
  flushers.set(orderId, flush)
  return () => {
    if (flushers.get(orderId) === flush) flushers.delete(orderId)
  }
}

/** True when the order may go on (no editor open, or its edits are saved); false when saving did not work. */
export async function flushOrderEdits(orderId: string): Promise<boolean> {
  const flush = flushers.get(orderId)
  return flush ? flush() : true
}
