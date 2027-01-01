// @vitest-environment node
import { getEventListeners } from 'node:events'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mergeAbortSignals } from './merge-abort-signals'

const original = Object.getOwnPropertyDescriptor(AbortSignal, 'any')
const listenerCount = (...signals: AbortSignal[]) =>
  signals.reduce((count, signal) => count + getEventListeners(signal, 'abort').length, 0)

describe.each(['with', 'without'])('mergeAbortSignals %s AbortSignal.any', (mode) => {
  beforeEach(() => {
    if (mode === 'without') Reflect.deleteProperty(AbortSignal, 'any')
  })
  afterEach(() => {
    if (original) Object.defineProperty(AbortSignal, 'any', original)
  })

  it('WHEN there are fewer than two signals THEN nothing is merged', () => {
    const { signal } = new AbortController()

    expect(mergeAbortSignals([]).signal).toBeUndefined()
    expect(mergeAbortSignals([signal]).signal).toBe(signal)
  })

  it.each([0, 1])('WHEN signal %i aborts first THEN its reason is kept', (index) => {
    const controllers = [new AbortController(), new AbortController()]
    const { signal } = mergeAbortSignals(controllers.map((controller) => controller.signal))
    expect(signal?.aborted).toBe(false)

    const reason = new DOMException('First', 'TimeoutError')
    controllers[index].abort(reason)
    controllers[1 - index].abort(new DOMException('Second', 'AbortError'))

    expect(signal?.aborted).toBe(true)
    expect(signal?.reason).toBe(reason)
    expect(listenerCount(...controllers.map((controller) => controller.signal))).toBe(0)
  })

  it('WHEN a signal is already aborted THEN the merged signal is aborted with its reason', () => {
    const open = new AbortController().signal
    const reason = new DOMException('Cancelled', 'AbortError')

    const { signal } = mergeAbortSignals([open, AbortSignal.abort(reason)])

    expect(signal?.aborted).toBe(true)
    expect(signal?.reason).toBe(reason)
    expect(listenerCount(open)).toBe(0)
  })
})

describe('mergeAbortSignals listeners without AbortSignal.any', () => {
  beforeEach(() => {
    Reflect.deleteProperty(AbortSignal, 'any')
  })
  afterEach(() => {
    if (original) Object.defineProperty(AbortSignal, 'any', original)
  })

  it('WHEN the caller aborts before the body is read THEN the merged signal aborts', () => {
    const controller = new AbortController()
    const { signal, releaseAfterBody } = mergeAbortSignals([controller.signal, new AbortController().signal])
    releaseAfterBody(new Response('{"ok":true}'))
    const reason = new DOMException('Cancelled', 'AbortError')

    controller.abort(reason)

    expect(signal?.reason).toBe(reason)
  })

  it('WHEN the body is read THEN the listeners are removed', async () => {
    const sources = [new AbortController().signal, new AbortController().signal]
    const { releaseAfterBody } = mergeAbortSignals(sources)
    const response = new Response('{"ok":true}')
    releaseAfterBody(response)
    expect(listenerCount(...sources)).toBe(2)

    await expect(response.json()).resolves.toEqual({ ok: true })

    expect(listenerCount(...sources)).toBe(0)
  })

  it('WHEN the answer has no body THEN the listeners are removed at once', () => {
    const sources = [new AbortController().signal, new AbortController().signal]
    mergeAbortSignals(sources).releaseAfterBody(new Response(null, { status: 204 }))

    expect(listenerCount(...sources)).toBe(0)
  })
})
