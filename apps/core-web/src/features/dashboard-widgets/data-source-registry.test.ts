import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWidgetRows } from './data-source-registry'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

afterEach(() => vi.useRealTimers())

describe('fetchWidgetRows', () => {
  it('WHEN the widget request times out THEN it rejects instead of returning empty rows', async () => {
    vi.useFakeTimers()
    const { fetchWithAuth } = await import('@/api/client')
    vi.mocked(fetchWithAuth).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
        }),
    )

    const result = expect(fetchWidgetRows('/api/inventory', 'inventory')).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(10_000)
    await result
  })
})
