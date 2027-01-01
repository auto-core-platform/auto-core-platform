import { QueryClientProvider } from '@tanstack/react-query'
import { render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import { createAppQueryClient } from '@/api/query-client'
import { useAdvanceLockDate, useSetClosingDate, useUpdateFinanceSettings } from '@/api/useFinance'
import { useUnlockFiscalPeriod } from '@/api/useFiscalPeriodUnlock'
import { postingLockKeys, usePostingLock } from '@/api/usePostingLock'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PostingDateField } from './PostingDateField'

registerGermanUiForTests()

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const answer = (lockDay: string | null) => () => Promise.resolve(new Response(JSON.stringify({ lockDay, lockedUntil: lockDay, closingUntil: null })))

function BillField() {
  const lock = usePostingLock({ billId: 'bill-1' })
  return <PostingDateField documentDate="2026-01-28" choice={null} lock={lock} onChange={vi.fn()} />
}

describe('posting lock of an open form (AUT-4613)', () => {
  // The app's client keeps answers fresh for five minutes; the lock must not.
  let client = createAppQueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const open = () => render(<BillField />, { wrapper })
  const input = () => screen.getByLabelText('Buchungsdatum')

  beforeEach(() => {
    client = createAppQueryClient()
    vi.mocked(fetchWithAuth).mockReset()
  })

  it.each([
    ['closed', '2025-12-31', '2026-01-31', '28.01.2026', '01.02.2026'],
    ['unlocked', '2026-01-31', null, '01.02.2026', '28.01.2026'],
  ])('reads the lock again when the month was %s between two openings', async (_case, before, after, first, second) => {
    vi.mocked(fetchWithAuth).mockImplementation(answer(before))
    const form = open()
    await waitFor(() => expect(input()).toHaveValue(first))
    form.unmount()

    vi.mocked(fetchWithAuth).mockImplementation(answer(after))
    open()

    // The cached answer of the first opening is not shown as the posting day.
    expect(input()).toHaveValue('')
    await waitFor(() => expect(input()).toHaveValue(second))
  })

  it('does not offer the bill date while the lock cannot be read', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(() => Promise.resolve(new Response('{}', { status: 403 })))
    open()

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(input()).toHaveValue('')
    expect(screen.getByText('Sperre nicht geladen, Tag gilt ab Buchung')).toBeInTheDocument()
  })

  type LockMutation = () => { mutateAsync: (input: never) => Promise<unknown> }
  it.each<[string, LockMutation, unknown]>([
    ['advancing the lock date', () => useAdvanceLockDate('le-1'), '2026-01-31'],
    ['beginning the closing of a month', () => useSetClosingDate('le-1'), { closingDate: '2026-01-31' }],
    ['saving the finance settings', () => useUpdateFinanceSettings('le-1'), {}],
    ['unlocking a period', () => useUnlockFiscalPeriod('le-1'), {}],
  ])('drops the cached lock after %s', async (_case, useLockMutation, variables) => {
    vi.mocked(fetchWithAuth).mockImplementation(() => Promise.resolve(new Response('{}')))
    const keys = [postingLockKeys.scope('bill-1', ''), postingLockKeys.booking({ invoiceId: 'inv-1' })]
    for (const key of keys) client.setQueryData(key, { lockDay: null })
    const { result } = renderHook(useLockMutation, { wrapper })

    await result.current.mutateAsync(variables as never)

    expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true])
  })
})
