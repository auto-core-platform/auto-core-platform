import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StockPrepDialog } from './StockPrepDialog'

const state = vi.hoisted(() => ({ capability: true, createTask: vi.fn() }))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: undefined }),
  selectEffectiveCapabilities: () => ({ pickerl57a: state.capability }),
}))
vi.mock('@/api/workshop', () => ({
  useCreateWorkshopOrder: () => ({ mutateAsync: async () => ({ id: 'order-1' }), isPending: false }),
  useCreateWorkshopTask: () => ({ mutateAsync: state.createTask, isPending: false }),
}))

afterEach(() => {
  cleanup()
  state.capability = true
  state.createTask.mockReset()
})

async function orderPickerlScope() {
  render(
    <MemoryRouter>
      <StockPrepDialog vehicle={{ id: 'v1' }} open onOpenChange={() => {}} />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByLabelText('§57a-Begutachtung'))
  fireEvent.click(screen.getByRole('button', { name: /anlegen|erstellen|starten/i }))
  await waitFor(() => expect(state.createTask).toHaveBeenCalled())
  return state.createTask.mock.calls[0][0]
}

describe('stock prep with §57a (AUT-3604)', () => {
  it('WHEN §57a is chosen THEN the task is a Pickerl task, so completing it records the new sticker', async () => {
    expect(await orderPickerlScope()).toMatchObject({ orderId: 'order-1', isPickerl: true })
  })

  it('WHEN §57a does not apply to the company THEN the task stays a plain task', async () => {
    state.capability = false
    expect(await orderPickerlScope()).toMatchObject({ isPickerl: false })
  })
})
