import { createElement } from 'react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { initI18n } from '@/lib/i18n'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { useConfirmBankTransaction, useIgnoreBankTransaction } from './useBankReconciliation'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/auth/use-scope-context-digest', () => ({ useScopeContextDigest: () => 'scope' }))

const mockedFetch = vi.mocked(fetchWithAuth)

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children)
  return { wrapper, invalidate }
}

function reply(status: number, body: unknown) {
  mockedFetch.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))
}

const confirmInput = { transactionId: 'tx-1', expectedVersion: 1, invoiceId: 'inv-1' }
const ignoreInput = { transactionId: 'tx-1', expectedVersion: 1, reason: 'Duplikat' }

async function failWith(run: () => Promise<unknown>) {
  let thrown: unknown
  await act(async () => {
    try {
      await run()
    } catch (error) {
      thrown = error
    }
  })
  return thrown
}

describe('bank reconciliation action errors (AUT-2910)', () => {
  beforeAll(async () => {
    await initI18n({ language: 'de' })
  })
  beforeEach(() => mockedFetch.mockReset())

  it.each([
    ['confirm', () => useConfirmBankTransaction(), confirmInput],
    ['ignore', () => useIgnoreBankTransaction(), ignoreInput],
  ] as const)('%s keeps the code on 409 and reloads list, counters and suggestions', async (_name, useHook, input) => {
    const { wrapper, invalidate } = setup()
    const { result } = renderHook(() => useHook(), { wrapper })
    reply(409, { code: 'BANK_RECONCILIATION_CONFLICT', message: 'conflict' })

    const error = await failWith(() => result.current.mutateAsync(input as never))

    expect(getErrorCode(error)).toBe('BANK_RECONCILIATION_CONFLICT')
    expect(getErrorMessage(error, 'Fallback')).not.toBe('Fallback')
    expect(invalidate).toHaveBeenCalled()
  })

  it.each([
    ['confirm', () => useConfirmBankTransaction(), confirmInput],
    ['ignore', () => useIgnoreBankTransaction(), ignoreInput],
  ] as const)('%s keeps FISCAL_PERIOD_LOCKED on 422 without reloading', async (_name, useHook, input) => {
    const { wrapper, invalidate } = setup()
    const { result } = renderHook(() => useHook(), { wrapper })
    reply(422, { code: 'FISCAL_PERIOD_LOCKED', message: 'locked' })

    const error = await failWith(() => result.current.mutateAsync(input as never))

    expect(getErrorCode(error)).toBe('FISCAL_PERIOD_LOCKED')
    expect(getErrorMessage(error, 'Fallback')).not.toBe('Fallback')
    expect(invalidate).not.toHaveBeenCalled()
  })

  it.each([
    ['confirm', () => useConfirmBankTransaction(), confirmInput],
    ['ignore', () => useIgnoreBankTransaction(), ignoreInput],
  ] as const)('%s uses the fallback on a network error without reloading', async (_name, useHook, input) => {
    const { wrapper, invalidate } = setup()
    const { result } = renderHook(() => useHook(), { wrapper })
    mockedFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    const error = await failWith(() => result.current.mutateAsync(input as never))

    expect(getErrorMessage(error, 'Fallback')).toBe('Fallback')
    expect(invalidate).not.toHaveBeenCalled()
  })
})
