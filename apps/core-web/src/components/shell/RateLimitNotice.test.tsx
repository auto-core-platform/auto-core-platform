import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import { fetchWithRateLimitRetry, RATE_LIMIT_MAX_RETRIES } from '@/api/rate-limit-wait'
import { changeUiLanguage, i18n, I18nProvider } from '@/lib/i18n'
import { RateLimitNotice } from './RateLimitNotice'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const limited = (retryAfter: string) =>
  new Response(null, { status: 429, headers: { 'Retry-After': retryAfter } })
const ok = () => new Response('{}', { status: 200 })

function renderNotice() {
  return render(
    <I18nProvider>
      <RateLimitNotice />
    </I18nProvider>,
  )
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

describe('sign-in calls that hit a rate limit (AUT-4434)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('de')
    vi.useFakeTimers()
    vi.mocked(fetchWithAuth).mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the message, waits Retry-After and repeats the call', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(limited('12')).mockResolvedValueOnce(ok())
    renderNotice()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    const result = fetchWithRateLimitRetry('/api/auth/me')
    await advance(0)
    expect(screen.getByRole('status')).toHaveTextContent('Zu viele Anfragen. Neuer Versuch in 12 s.')

    await advance(11_000)
    expect(screen.getByRole('status')).toHaveTextContent('Neuer Versuch in 1 s.')
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)

    await advance(1_000)
    expect((await result).status).toBe(200)
    expect(fetchWithAuth).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows the message in English', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValueOnce(limited('3')).mockResolvedValueOnce(ok())
    renderNotice()
    await act(() => changeUiLanguage('en'))

    const result = fetchWithRateLimitRetry('/api/auth/me')
    await advance(0)
    expect(screen.getByRole('status')).toHaveTextContent('Too many requests. Retrying in 3 s.')
    await advance(3_000)
    await result
  })

  it('returns the 429 after the last retry', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => limited('1'))

    const result = fetchWithRateLimitRetry('/api/auth/me')
    await advance(RATE_LIMIT_MAX_RETRIES * 1_000)

    expect((await result).status).toBe(429)
    expect(fetchWithAuth).toHaveBeenCalledTimes(RATE_LIMIT_MAX_RETRIES + 1)
  })

  it('stops waiting when the request is cancelled', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(limited('30'))
    renderNotice()
    const controller = new AbortController()

    const result = fetchWithRateLimitRetry('/api/auth/me', { signal: controller.signal })
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' })
    await advance(0)
    act(() => controller.abort())

    await rejected
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })

  it('does not repeat a call that a newer one has replaced', async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(limited('1'))

    const result = fetchWithRateLimitRetry('/api/auth/me', undefined, () => false)
    await advance(1_000)

    expect((await result).status).toBe(429)
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })
})
