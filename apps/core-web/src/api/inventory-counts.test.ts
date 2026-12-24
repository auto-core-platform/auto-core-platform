import { describe, expect, it } from 'vitest'
import { createCountEntryQueue } from '@/pages/inventory-counts/inventory-count-entry-queue'
import { readEntryAnswer } from './inventory-counts'

const slowBody = (name: string) =>
  ({ ok: true, json: () => Promise.reject(new DOMException('The operation timed out.', name)) }) as unknown as Response

describe('inventory count entry answer (AUT-3167)', () => {
  it.each(['TimeoutError', 'AbortError'])('keeps the quantity and its id when reading the answer ends in %s', async (name) => {
    window.localStorage.clear()
    const queue = createCountEntryQueue('acp:inventory-count-queue:slow', () => 'refused')
    const ids: string[] = []
    const send = (request: { clientEntryId: string }) => {
      ids.push(request.clientEntryId)
      return readEntryAnswer(slowBody(name), 'failed')
    }
    const draft = { lineId: 'line-1', sku: 'FILTER-01', locationCode: 'BIN-A1', quantity: 4 }

    await expect(queue.submit(draft, send)).resolves.toBe('queued')
    await queue.flush(send)

    expect(queue.getSnapshot().items).toEqual([expect.objectContaining({ quantity: 4, id: ids[0] })])
    expect(queue.getSnapshot().items[0].error).toBeUndefined()
    expect(ids).toEqual([ids[0], ids[0]])
  })
})
