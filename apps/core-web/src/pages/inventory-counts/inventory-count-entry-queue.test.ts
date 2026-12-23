import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createCountEntryQueue, type CountEntryDraft, type CountEntryRequest } from './inventory-count-entry-queue'

const KEY = 'acp:inventory-count-queue:test'
const draft: CountEntryDraft = { lineId: 'line-1', sku: 'FILTER-01', locationCode: 'BIN-A1', quantity: 4 }
const offline = () => Promise.reject(new TypeError('Failed to fetch'))
const refused = (status: number) => () => Promise.reject(Object.assign(new Error('refused'), { status }))
const queue = () => createCountEntryQueue(KEY, (error) => (error as Error).message)

describe('inventory count entry queue (AUT-3167)', () => {
  beforeEach(() => window.localStorage.clear())

  it('keeps unanswered quantities on the device, also for a new page load', async () => {
    const first = queue()
    await expect(first.submit(draft, offline)).resolves.toBe('queued')
    await expect(first.submit({ ...draft, quantity: 7 }, offline)).resolves.toBe('queued')

    expect(queue().getSnapshot().items.map((item) => item.quantity)).toEqual([4, 7])
    expect(first.getSnapshot().unreachable).toBe(true)
  })

  it('resends oldest first with the same id and the time of counting', async () => {
    const first = queue()
    const sent: CountEntryRequest[] = []
    await first.submit(draft, (request) => {
      sent.push(request)
      return offline()
    })
    const { capturedAt } = first.getSnapshot().items[0]

    await first.flush(async (request) => sent.push(request))

    expect(sent[0].countedAt).toBeUndefined()
    expect(sent[1]).toEqual({ ...sent[0], countedAt: capturedAt, queued: true })
    expect(first.getSnapshot().items).toEqual([])
    expect(window.localStorage.getItem(KEY)).toBeNull()
  })

  it('sends a quantity that was blocked behind an unanswered one with its count time', async () => {
    const first = queue()
    await first.submit(draft, offline)
    await first.submit({ ...draft, quantity: 7 }, offline)
    const captured = first.getSnapshot().items.map((item) => item.capturedAt)
    const sent: CountEntryRequest[] = []

    await first.flush(async (request) => sent.push(request))

    expect(sent.map((request) => request.countedAt)).toEqual(captured)
  })

  it('keeps the chosen count-sheet time', async () => {
    const send = vi.fn().mockResolvedValue(undefined)
    await queue().submit({ ...draft, sessionCountedAt: '2026-01-02T08:00:00.000Z' }, send)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ countedAt: '2026-01-02T08:00:00.000Z' }))
  })

  it('hands a quantity refused on the first send back to the caller', async () => {
    const first = queue()
    await expect(first.submit(draft, refused(500))).rejects.toThrow('refused')
    expect(first.getSnapshot().items).toEqual([])
  })

  it('keeps a refused resend as not saved until it is discarded', async () => {
    const first = queue()
    await first.submit(draft, offline)
    await first.flush(refused(503))
    expect(first.getSnapshot().items[0].error).toBeUndefined()

    await first.flush(refused(409))
    const [item] = first.getSnapshot().items
    expect(item.error).toBe('refused')

    first.discard(item.id)
    expect(first.getSnapshot().items).toEqual([])
  })

  it('does not send twice while a send is still running', async () => {
    const first = queue()
    let answer: () => void = () => undefined
    const send = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)))
    const outcome = first.submit(draft, send)
    void first.flush(send)
    answer()
    await expect(outcome).resolves.toBe('saved')
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('resends at once when the network comes back while a send is still failing', async () => {
    const first = queue()
    let failSend = (_error: Error) => {}
    const outcome = first.submit(draft, () => new Promise((_resolve, reject) => (failSend = reject)))
    const resend = vi.fn().mockResolvedValue(undefined)

    first.reconnected(resend)
    expect(resend).not.toHaveBeenCalled()
    failSend(new TypeError('Failed to fetch'))

    await expect(outcome).resolves.toBe('queued')
    await vi.waitFor(() => expect(first.getSnapshot().items).toEqual([]))
    expect(resend).toHaveBeenCalledTimes(1)
  })

  it('reports that the device could not store the quantity', async () => {
    const setItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    const first = queue()
    await first.submit(draft, offline)
    expect(first.getSnapshot()).toMatchObject({ persisted: false, items: [expect.objectContaining({ quantity: 4 })] })
    setItem.mockRestore()
  })
})
