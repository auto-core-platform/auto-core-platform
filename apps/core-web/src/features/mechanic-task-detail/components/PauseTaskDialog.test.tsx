import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PauseTaskDialog } from './PauseTaskDialog'
import { deWorkshop } from '@/test/de-workshop'

const reasons = deWorkshop.mechanic.taskDetail.pause.reasons
const pause = deWorkshop.mechanic.taskDetail.pause

function setup(pending = false) {
  const onConfirm = vi.fn()
  render(<PauseTaskDialog open pending={pending} onOpenChange={vi.fn()} onConfirm={onConfirm} />)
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
})
