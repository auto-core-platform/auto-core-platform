import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PauseTaskDialog } from './PauseTaskDialog'
import { deWorkshop } from '@/test/de-workshop'

const reasons = deWorkshop.mechanic.taskDetail.pause.reasons
const pause = deWorkshop.mechanic.taskDetail.pause

function setup(pending = false) {
  const onConfirm = vi.fn()
  render(<PauseTaskDialog open pending={pending} savingNotes={false} onOpenChange={vi.fn()} onConfirm={onConfirm} />)
  return onConfirm
}

afterEach(cleanup)

describe('PauseTaskDialog', () => {
  it('preselects nothing and offers no confirm button before a reason is chosen', () => {
    const onConfirm = setup()
    expect(screen.queryByRole('button', { name: pause.confirm })).toBeNull()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('confirms a listed reason with a single tap', () => {
    const onConfirm = setup()
    fireEvent.click(screen.getByRole('button', { name: reasons.WAITING_CUSTOMER }))
    expect(onConfirm).toHaveBeenCalledWith('WAITING_CUSTOMER')
  })

  it('asks for a text on "Sonstiges" and sends it trimmed', () => {
    const onConfirm = setup()
    fireEvent.click(screen.getByRole('button', { name: reasons.OTHER }))
    expect(onConfirm).not.toHaveBeenCalled()
    const confirm = screen.getByRole('button', { name: pause.confirm }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(screen.getByTestId('pause-note-input'), { target: { value: '  Bühne belegt ' } })
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    expect(onConfirm).toHaveBeenCalledWith('OTHER', 'Bühne belegt')
  })

  it('focuses a visibly labelled note field, states why confirm is locked and drops the tap hint', () => {
    setup()
    expect(screen.queryByText('Grund antippen, um zu pausieren.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: reasons.OTHER }))
    const field = screen.getByLabelText(new RegExp(pause.noteLabel))
    expect(document.activeElement).toBe(field)
    expect(field.getAttribute('aria-required')).toBe('true')
    expect(screen.queryByText('Grund antippen, um zu pausieren.')).toBeNull()
    const confirm = screen.getByRole('button', { name: pause.confirm }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe(pause.confirmDisabledReason)
    expect(confirm.getAttribute('aria-describedby')).toBe(screen.getByTestId('disabled-reason').id)
    fireEvent.change(field, { target: { value: 'x' } })
    expect(confirm.disabled).toBe(false)
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  it('forgets "Sonstiges" and its text when the dialog is closed and opened again', () => {
    const onConfirm = vi.fn()
    const props = { pending: false, savingNotes: false, onOpenChange: vi.fn(), onConfirm }
    const { rerender } = render(<PauseTaskDialog open {...props} />)
    fireEvent.click(screen.getByRole('button', { name: reasons.OTHER }))
    fireEvent.change(screen.getByTestId('pause-note-input'), { target: { value: 'Bühne belegt' } })
    rerender(<PauseTaskDialog open={false} {...props} />)
    rerender(<PauseTaskDialog open {...props} />)
    expect(screen.queryByTestId('pause-note-input')).toBeNull()
    expect(screen.queryByRole('button', { name: pause.confirm })).toBeNull()
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
