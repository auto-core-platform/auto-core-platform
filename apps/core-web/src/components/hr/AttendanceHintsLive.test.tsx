import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { useTranslation } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAttendanceHints } from '@/api/hr-attendance-rules'
import { registerGermanUiForTests } from '@/test/german-ui'
import { DayHints } from './AttendanceHints'

registerGermanUiForTests()

const fetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('@/api/client', () => ({ fetchWithAuth }))

const DAY = '2026-12-05'
const row = (hints: unknown[]) => [{ employeeId: 'employee-1', weeks: [], hints }]
const breakHint = { kind: 'BREAK', day: DAY, actualMinutes: 0, limitMinutes: 30, weeks: null }

function Harness({ running, enabled }: { running: boolean; enabled?: boolean }) {
  useTranslation('hr')
  const hints = useAttendanceHints({ from: DAY, to: DAY, employeeId: enabled === false ? '' : 'employee-1' }, { running, enabled })
  return <DayHints data={hints.data} error={hints.error} />
}

function renderHints(props: { running: boolean; enabled?: boolean }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } } })
  render(
    <QueryClientProvider client={client}>
      <Harness {...props} />
    </QueryClientProvider>,
  )
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
  fetchWithAuth.mockReset()
  let calls = 0
  fetchWithAuth.mockImplementation(() => Promise.resolve(new Response(JSON.stringify(row(calls++ ? [breakHint] : [])))))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('working time hints of a running shift (AUT-3010)', () => {
  it('WHEN a running shift crosses the break limit THEN the break hint shows without a punch or reload', async () => {
    renderHints({ running: true })
    await advance(0)
    expect(screen.queryByTestId('attendance-hint-BREAK')).not.toBeInTheDocument()

    await advance(30_000)
    await advance(10)

    expect(screen.getByTestId('attendance-hint-BREAK')).toHaveTextContent('0:30')
  })

  it('WHEN no shift is running THEN the hints are not polled', async () => {
    renderHints({ running: false })
    await advance(90_000)

    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })

  it('WHEN no person is chosen THEN nothing is requested', async () => {
    renderHints({ running: true, enabled: false })
    await advance(90_000)

    expect(fetchWithAuth).not.toHaveBeenCalled()
  })
})
