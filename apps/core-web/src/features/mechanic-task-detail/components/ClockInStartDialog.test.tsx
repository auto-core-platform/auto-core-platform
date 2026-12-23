import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useHrMeClock } from '@/api/hr'
import { deWorkshop } from '@/test/de-workshop'
import { ClockInStartDialog } from './ClockInStartDialog'

vi.mock('@/api/hr', () => ({ useHrMeClock: vi.fn() }))

const text = deWorkshop.mechanic.taskDetail.clockInStart
const renderWith = (data: object | undefined, isFetchedAfterMount = true) => {
  vi.mocked(useHrMeClock).mockReturnValue({ data, isFetchedAfterMount } as unknown as ReturnType<typeof useHrMeClock>)
  render(<ClockInStartDialog open pending={false} savingNotes={false} onOpenChange={vi.fn()} onConfirm={vi.fn()} />)
}
const confirm = () => screen.queryByRole('button', { name: text.confirm })

describe('ClockInStartDialog on a booked vacation day (AUT-3004)', () => {
  it('shows the reason and does not offer Kommen und starten', () => {
    renderWith({ state: 'CLOCKED_OUT', leaveBlocksClockIn: true })

    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(text.onLeave)
    expect(confirm()).not.toBeInTheDocument()
  })

  it.each(['PAUSED', 'AT_DOCTOR'])('still offers the return while %s', (state) => {
    renderWith({ state, leaveBlocksClockIn: true })

    expect(confirm()).toBeEnabled()
  })

  it('offers it without booked vacation and reads the attendance fresh', () => {
    renderWith({ state: 'CLOCKED_OUT', leaveBlocksClockIn: false })

    expect(confirm()).toBeEnabled()
    expect(useHrMeClock).toHaveBeenCalledWith({ refetchOnMount: 'always' })
  })

  it('cannot be tapped before the attendance has answered', () => {
    renderWith(undefined, false)

    expect(confirm()).toBeDisabled()
  })

  it('keeps the button when the attendance cannot be read: the server decides', () => {
    renderWith(undefined)

    expect(confirm()).toBeEnabled()
  })
})
