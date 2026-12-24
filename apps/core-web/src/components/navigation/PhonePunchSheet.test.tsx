import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { HrClockResponse, HrMeResponse } from '@/api/hr'
import * as hrApi from '@/api/hr'
import { changeUiLanguage } from '@/lib/i18n'
import { PhonePunchSheet } from './PhonePunchSheet'

vi.mock('@/api/hr')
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
  render(<PhonePunchSheet open onOpenChange={onOpenChange} onSignOut={onSignOut} />)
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
