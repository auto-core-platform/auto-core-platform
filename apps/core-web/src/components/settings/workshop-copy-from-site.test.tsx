import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as React from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import deSettings from '../../../../../locales/de/settings.json'
import { WorkshopCopyFromSite } from './workshop-copy-from-site'

const { state } = vi.hoisted(() => ({
  state: {
    sites: [
      { id: 'site-wien', name: 'Wien Werkstatt' },
      { id: 'site-graz', name: 'Graz Workshop' },
    ],
    hours: vi.fn(),
    holidays: vi.fn(),
  },
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: 'site-graz' } }) }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: state.sites }) }))
vi.mock('@/api/workshop-site-copy', () => ({
  useCopyOpeningHoursFromSite: () => ({ mutateAsync: state.hours, isPending: false }),
  useCopyHolidaysFromSite: () => ({ mutateAsync: state.holidays, isPending: false }),
}))
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: React.ReactNode }) => (
    <select aria-label={deSettings.copyFromSite.sourceLabel} value={value} onChange={(event) => onValueChange(event.target.value)}>
      <option value=''>-</option>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => <option value={value}>{children}</option>,
}))

function openDialog() {
  fireEvent.click(screen.getByRole('button', { name: deSettings.copyFromSite.button }))
}

describe('WorkshopCopyFromSite (AUT-2155)', () => {
  beforeEach(() => {
    state.sites = [
      { id: 'site-wien', name: 'Wien Werkstatt' },
      { id: 'site-graz', name: 'Graz Workshop' },
    ]
    state.hours.mockReset()
    state.holidays.mockReset()
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
  })
  afterEach(cleanup)

  it('copies opening hours from the chosen other site', async () => {
    state.hours.mockResolvedValue({ leaveRecalc: { recalculatedLeaves: 0, refundedMinutes: 0, skippedLeaves: 0 } })
    render(<WorkshopCopyFromSite kind='hours' />)
    openDialog()

    expect(screen.getByText(deSettings.copyFromSite.hours.title)).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Graz Workshop' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.copyFromSite.confirm })).toBeDisabled()

    fireEvent.change(screen.getByLabelText(deSettings.copyFromSite.sourceLabel), { target: { value: 'site-wien' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.copyFromSite.confirm }))

    await waitFor(() => expect(state.hours).toHaveBeenCalledWith('site-wien'))
    expect(toast.success).toHaveBeenCalledWith('Öffnungszeiten von Wien Werkstatt übernommen')
  })

  it('hands the copied settings to the caller so its form can reset', async () => {
    const copied = { slotMinutes: 30, leaveRecalc: { recalculatedLeaves: 0, refundedMinutes: 0, skippedLeaves: 0 } }
    state.hours.mockResolvedValue(copied)
    const onHoursCopied = vi.fn()
    render(<WorkshopCopyFromSite kind='hours' onHoursCopied={onHoursCopied} />)
    openDialog()

    fireEvent.change(screen.getByLabelText(deSettings.copyFromSite.sourceLabel), { target: { value: 'site-wien' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.copyFromSite.confirm }))

    await waitFor(() => expect(onHoursCopied).toHaveBeenCalledWith(copied))
  })

  it('copies holidays and reports copied and skipped days', async () => {
    state.holidays.mockResolvedValue({ copied: 7, skipped: 2, recalculatedLeaves: 2, refundedMinutes: -1020, skippedLeaves: 0 })
    render(<WorkshopCopyFromSite kind='holidays' />)
    openDialog()

    fireEvent.change(screen.getByLabelText(deSettings.copyFromSite.sourceLabel), { target: { value: 'site-wien' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.copyFromSite.confirm }))

    await waitFor(() => expect(state.holidays).toHaveBeenCalledWith('site-wien'))
    expect(toast.success).toHaveBeenCalledWith('7 Feiertage von Wien Werkstatt übernommen (2 übersprungen)')
    expect(toast.success).toHaveBeenCalledWith('2 Urlaubsbuchungen neu berechnet')
  })

  it('keeps the dialog open and shows an error toast when copying fails', async () => {
    state.holidays.mockRejectedValue(new Error('nope'))
    render(<WorkshopCopyFromSite kind='holidays' />)
    openDialog()

    fireEvent.change(screen.getByLabelText(deSettings.copyFromSite.sourceLabel), { target: { value: 'site-wien' } })
    fireEvent.click(screen.getByRole('button', { name: deSettings.copyFromSite.confirm }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deSettings.copyFromSite.toast.failed))
    expect(screen.getByText(deSettings.copyFromSite.holidays.title)).toBeInTheDocument()
  })

  it('renders nothing when there is no other site to copy from (empty state)', () => {
    state.sites = [{ id: 'site-graz', name: 'Graz Workshop' }]
    render(<WorkshopCopyFromSite kind='hours' />)

    expect(screen.queryByRole('button', { name: deSettings.copyFromSite.button })).not.toBeInTheDocument()
  })
})
