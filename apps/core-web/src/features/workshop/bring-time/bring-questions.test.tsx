import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BringQuestionDialog } from '@/components/workshop/bring-time/BringQuestionDialog'
import { bringQuestionOf, withBringQuestions } from './bring-questions'

vi.mock('@/api/workshop', () => ({ useWorkshopSettings: () => ({ data: { timezone: 'Europe/Vienna' } }) }))

function refusal(data: Record<string, unknown>) {
  return Object.assign(new Error('refused'), { status: 409, data })
}

const full = () =>
  refusal({ code: 'WORKSHOP_BRING_SLOT_FULL', bringAt: '2027-01-13T06:30:00.000Z', nextBringAt: '2027-01-13T06:45:00.000Z' })
const decision = (canKeep: string) =>
  refusal({
    code: 'WORKSHOP_BRING_DECISION_REQUIRED',
    bringAt: '2027-01-13T07:00:00.000Z',
    defaultBringAt: '2027-01-13T06:30:00.000Z',
    canKeep,
  })

async function ask(error: Error) {
  const send = vi.fn().mockRejectedValueOnce(error).mockResolvedValue('saved')
  render(<BringQuestionDialog />)
  let result: Promise<unknown> = Promise.resolve()
  await act(async () => {
    result = withBringQuestions(send)
    result.catch(() => undefined)
  })
  return { send, result }
}

const click = (name: RegExp | string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))

describe('bring time questions (AUT-4622)', () => {
  it('proposes the next free quarter hour and repeats the booking with it', async () => {
    const { send, result } = await ask(full())
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Annahme voll')
    await click(/07:45 verwenden/)
    await expect(result).resolves.toBe('saved')
    expect(send).toHaveBeenLastCalledWith({ bringAt: '2027-01-13T06:45:00.000Z' })
  })

  it('books over the limit only after the question', async () => {
    const { send, result } = await ask(full())
    expect(send).toHaveBeenCalledTimes(1)
    await click('Trotzdem buchen')
    await expect(result).resolves.toBe('saved')
    expect(send).toHaveBeenLastCalledWith({ allowBringOverLimit: true })
  })

  it('keeps the refusal when the adviser cancels', async () => {
    const { send, result } = await ask(full())
    await click('Abbrechen')
    await expect(result).rejects.toThrow('refused')
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('asks about a typed time: keep it or use the default', async () => {
    const { send, result } = await ask(decision('true'))
    await click(/08:00 behalten/)
    await expect(result).resolves.toBe('saved')
    expect(send).toHaveBeenLastCalledWith({ keepBringAt: true })
  })

  it('offers only the default when the typed time would be after the new start', async () => {
    const { send, result } = await ask(decision('false'))
    expect(screen.queryByRole('button', { name: /behalten/ })).not.toBeInTheDocument()
    await click(/07:30 verwenden/)
    await expect(result).resolves.toBe('saved')
    expect(send).toHaveBeenLastCalledWith({ bringAt: null })
  })

  it('leaves other errors and unanswerable questions alone', async () => {
    expect(bringQuestionOf(refusal({ code: 'WORKSHOP_BAY_OCCUPIED' }))).toBeNull()
    // No dialog is mounted here, so the refusal comes straight back.
    await expect(withBringQuestions(() => Promise.reject(full()))).rejects.toThrow('refused')
  })
})
