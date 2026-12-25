import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deNav from '../../../../../locales/de/nav.json'
import type { HrClockResponse, HrMeResponse } from '@/api/hr'
import * as hrApi from '@/api/hr'
import { changeUiLanguage } from '@/lib/i18n'
import { PhonePunchSheet } from './PhonePunchSheet'

vi.mock('@/api/hr')
// Loaded lazily and tested in AttendanceRequests.test.tsx. On a slow runner it was ready during a test and failed without a QueryClient.
vi.mock('@/components/hr/MyAttendanceRequests', () => ({ PunchSheetAttendanceRequests: () => null }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const clock = { state: 'CLOCKED_IN', timezone: 'Europe/Vienna', todayEvents: [] } as unknown as HrClockResponse

function mockMe(name: string | undefined) {
  const data = name ? ({ employee: { name } } as HrMeResponse) : undefined
  vi.mocked(hrApi.useHrMe).mockReturnValue({ data } as ReturnType<typeof hrApi.useHrMe>)
}

function mockPunch() {
  const mutate = vi.fn((_payload, options) =>
    options.onSuccess({ state: 'PAUSED', event: { type: 'PAUSE', occurredAt: new Date().toISOString() } }),
  )
  vi.mocked(hrApi.usePunchClock).mockReturnValue({ mutate, isPending: false } as unknown as ReturnType<typeof hrApi.usePunchClock>)
}

function renderSheet() {
  const onOpenChange = vi.fn()
  const onSignOut = vi.fn()
  render(
    <MemoryRouter>
      <PhonePunchSheet open onOpenChange={onOpenChange} onSignOut={onSignOut} />
    </MemoryRouter>,
  )
  return { onOpenChange, onSignOut }
}

describe('PhonePunchSheet (AUT-3023)', () => {
  beforeEach(() => {
    vi.mocked(hrApi.useHrMeClock).mockReturnValue({ data: clock, error: null } as ReturnType<typeof hrApi.useHrMeClock>)
    mockMe('Lukas Hofer')
    mockPunch()
  })

  afterEach(async () => {
    cleanup()
    vi.clearAllMocks()
    await changeUiLanguage('de')
  })

  it('names the person in the heading', async () => {
    renderSheet()
    expect((await screen.findByRole('heading')).textContent).toBe('Zeiterfassung – Lukas Hofer')
    expect(screen.getByText('Nicht Sie?').nextElementSibling?.textContent).toBe('Abmelden')
  })

  it('names the person in the success message', async () => {
    renderSheet()
    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }))
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^Lukas Hofer: Pause ab /))
  })

  it('closes and signs out from the sheet, 44px target', async () => {
    const { onOpenChange, onSignOut } = renderSheet()
    const signOut = await screen.findByRole('button', { name: 'Abmelden' })
    expect(signOut.className).toContain('min-h-11')
    fireEvent.click(signOut)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onSignOut).toHaveBeenCalledTimes(1)
  })

  it('without a linked name keeps the plain heading and the sign-out', async () => {
    mockMe(undefined)
    renderSheet()
    expect((await screen.findByRole('heading')).textContent).toBe('Zeiterfassung')
    expect(screen.getByText('Nicht Sie?').nextElementSibling?.textContent).toBe('Abmelden')
  })

  it('shows the heading and sign-out in English', async () => {
    await changeUiLanguage('en')
    renderSheet()
    expect((await screen.findByRole('heading')).textContent).toBe('Time clock – Lukas Hofer')
    expect(screen.getByText('Not you?').nextElementSibling?.textContent).toBe('Sign out')
  })
})

const event = (type: string, occurredAt: string) => ({ id: `${type}-${occurredAt}`, type, occurredAt })
const summary = { workMinutes: 432, pauseMinutes: 30, doctorMinutes: 0, runningSince: '2026-03-10T11:30:00Z' }

function mockClock(data: Record<string, unknown> | undefined, error: Error | null = null) {
  vi.mocked(hrApi.useHrMeClock).mockReturnValue({
    data: data && { timezone: 'Europe/Vienna', ...data },
    error,
  } as unknown as ReturnType<typeof hrApi.useHrMeClock>)
}

function renderClock(data: Record<string, unknown>) {
  mockClock(data)
  return renderSheet().onOpenChange
}

describe('PhonePunchSheet (AUT-3021)', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
    mockMe('Lukas Hofer')
    mockPunch()
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows today work, break and the Kommen time of the running shift', () => {
    renderClock({
      state: 'CLOCKED_IN',
      summary,
      todayEvents: [
        event('CLOCK_IN', '2026-03-10T03:00:00Z'),
        event('CLOCK_OUT', '2026-03-10T04:00:00Z'),
        event('CLOCK_IN', '2026-03-10T06:05:00Z'),
        event('PAUSE', '2026-03-10T11:00:00Z'),
        event('CLOCK_IN', '2026-03-10T11:30:00Z'),
      ],
    })

    expect(screen.getByTestId('punch-today').textContent).toBe('Heute 7:12 h · Pause 0:30 h, seit 07:05')
  })

  it('falls back to the running start for a shift over midnight', () => {
    renderClock({ state: 'CLOCKED_IN', summary, todayEvents: [] })

    expect(screen.getByTestId('punch-today').textContent).toBe('Heute 7:12 h · Pause 0:30 h, seit 12:30')
  })

  it('names no start while clocked out and shows zero for a day without punches', () => {
    renderClock({ state: 'CLOCKED_OUT', summary: { ...summary, workMinutes: 0, pauseMinutes: 0, runningSince: null }, todayEvents: [] })

    expect(screen.getByTestId('punch-today').textContent).toBe('Heute 0:00 h · Pause 0:00 h')
  })

  it('links to the own times and closes the sheet on the way', () => {
    const onOpenChange = renderClock({ state: 'CLOCKED_OUT', summary, todayEvents: [] })
    const link = screen.getByRole('link', { name: deNav.phoneNav.myTimes })

    expect(link.getAttribute('href')).toBe('/mechanic/times')
    fireEvent.click(link)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('shows neither totals nor link when the clock cannot be loaded', () => {
    mockClock(undefined, new Error('boom'))
    renderSheet()

    expect(screen.getByText(deNav.phoneNav.punchUnavailable)).toBeTruthy()
    expect(screen.queryByTestId('punch-today')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
