// @vitest-environment node
import { getEventListeners } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth, resolveApiUrl } from './client'
import { EXPORT_REQUEST_TIMEOUT_MS, RequestTimeoutError } from './request-timeout'

const firebaseMocks = vi.hoisted(() => {
  const currentUser = {
    getIdToken: vi.fn().mockResolvedValue('firebase-id-token'),
  }
  return { currentUser }
})

vi.mock('@/lib/firebase', () => ({
  firebaseAuth: {
    currentUser: firebaseMocks.currentUser,
  },
}))

vi.mock('@/lib/runtime-flags', () => ({
  getE2ETestToken: () => null,
  isE2ETestTokenAuthEnabled: () => false,
}))

describe('resolveApiUrl', () => {
  it('preserves relative API paths when no API base URL is configured', () => {
    const input = '/api/auth/me'

    expect(resolveApiUrl(input)).toBe(input)
  })

  it('preserves URL API paths when no API base URL is configured', () => {
    const input = new URL('https://auto-core-platform-vande.web.app/api/auth/me?refresh=true')

    expect(resolveApiUrl(input)).toBe(input)
  })
})

describe('fetchWithAuth', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    firebaseMocks.currentUser.getIdToken.mockResolvedValue('firebase-id-token')
  })

  it('aborts /api/auth/me when the request hangs beyond the session timeout', async () => {
    const timeoutController = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal)

    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
        })
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const pending = fetchWithAuth('/api/auth/me')

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalled()
    })
    timeoutController.abort(new DOMException('Timeout', 'TimeoutError'))

    await expect(pending).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/me',
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    )
  })

  it('does not call fetch when the caller signal is already aborted before getIdToken', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const controller = new AbortController()
    controller.abort(new DOMException('Cancelled', 'AbortError'))

    await expect(
      fetchWithAuth('/api/inventory?page=1', { signal: controller.signal }),
    ).rejects.toThrow()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(firebaseMocks.currentUser.getIdToken).not.toHaveBeenCalled()
  })

  it('does not call fetch when the caller aborts while getIdToken is pending', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const controller = new AbortController()
    firebaseMocks.currentUser.getIdToken.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          setTimeout(() => resolve('late-token'), 50)
        }),
    )

    const pending = fetchWithAuth('/api/inventory?page=1', { signal: controller.signal })
    controller.abort(new DOMException('Cancelled', 'AbortError'))

    await expect(pending).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  const hangingFetch = () =>
    vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError')))
      })
    })

  it('WHEN a read gets no answer THEN it rejects with REQUEST_TIMEOUT after the read timeout', async () => {
    const timeoutController = new AbortController()
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal)
    const fetchMock = hangingFetch()
    vi.stubGlobal('fetch', fetchMock)

    const pending = fetchWithAuth('/api/inventory?page=1')
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    timeoutController.abort(new DOMException('Timeout', 'TimeoutError'))

    await expect(pending).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT', name: 'RequestTimeoutError' })
    expect(timeoutSpy).toHaveBeenCalledWith(20_000)
  })

  it('WHEN the caller cancels a read THEN it stays an abort and is not reported as a timeout', async () => {
    vi.stubGlobal('fetch', hangingFetch())
    const controller = new AbortController()
    const pending = fetchWithAuth('/api/inventory?page=1', { signal: controller.signal })
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    controller.abort(new DOMException('Cancelled', 'AbortError'))

    const error = await pending.catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(RequestTimeoutError)
    expect((error as Error).name).toBe('AbortError')
  })

  describe('without AbortSignal.any (iOS Safari below 17.4)', () => {
    const original = Object.getOwnPropertyDescriptor(AbortSignal, 'any')

    beforeEach(() => {
      Reflect.deleteProperty(AbortSignal, 'any')
    })
    afterEach(() => {
      if (original) Object.defineProperty(AbortSignal, 'any', original)
    })

    it('WHEN a read with a caller signal is answered THEN it resolves', async () => {
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{"ok":true}', { status: 200 }))))

      const response = await fetchWithAuth('/api/inventory?page=1', { signal: new AbortController().signal })

      await expect(response.json()).resolves.toEqual({ ok: true })
    })

    it('WHEN the read timeout fires THEN it rejects with REQUEST_TIMEOUT', async () => {
      const timeoutController = new AbortController()
      vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal)
      vi.stubGlobal('fetch', hangingFetch())
      const pending = fetchWithAuth('/api/inventory?page=1', { signal: new AbortController().signal })
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
      timeoutController.abort(new DOMException('Timeout', 'TimeoutError'))

      await expect(pending).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT', cause: { name: 'TimeoutError' } })
    })

    it('WHEN the caller cancels THEN the reason of the caller is kept', async () => {
      vi.stubGlobal('fetch', hangingFetch())
      const controller = new AbortController()
      const pending = fetchWithAuth('/api/inventory?page=1', { signal: controller.signal })
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
      const reason = new DOMException('Cancelled', 'AbortError')
      controller.abort(reason)

      await expect(pending).rejects.toBe(reason)
    })

    it.each([
      ['the body is read', () => Promise.resolve(new Response('{}', { status: 200 }))],
      ['the request fails', () => Promise.reject(new TypeError('Failed to fetch'))],
    ])('WHEN %s THEN no listener stays on the caller signal', async (_case, answer) => {
      vi.stubGlobal('fetch', vi.fn(answer))
      const { signal } = new AbortController()

      await fetchWithAuth('/api/inventory?page=1', { signal }).then((response) => response.json()).catch(() => undefined)

      expect(fetch).toHaveBeenCalled()
      expect(getEventListeners(signal, 'abort')).toHaveLength(0)
    })
  })

  it('WHEN an export passes a longer timeout THEN the read timeout is replaced', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 200 }))))

    await fetchWithAuth('/api/receivables/export.csv', { timeoutMs: EXPORT_REQUEST_TIMEOUT_MS })

    expect(timeoutSpy).toHaveBeenCalledWith(EXPORT_REQUEST_TIMEOUT_MS)
    expect(timeoutSpy).not.toHaveBeenCalledWith(20_000)
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('WHEN a %s mutation is sent THEN it has no timeout signal', async (method) => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })))
    vi.stubGlobal('fetch', fetchMock)

    await fetchWithAuth('/api/inventory', { method })

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit?]
    expect(init?.signal).toBeUndefined()
  })

  it('WHEN timeoutMs is null THEN a read waits without limit', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })))
    vi.stubGlobal('fetch', fetchMock)

    await fetchWithAuth('/api/inventory', { timeoutMs: null })

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit?]
    expect(init?.signal).toBeUndefined()
  })
})
