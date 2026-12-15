import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { deWorkshop } from '@/test/de-workshop'
import type { TaskHeaderActionHandlers, TaskHeaderActionState } from '../task-capabilities'
import { TaskHeaderActions } from './TaskHeaderActions'

const header = deWorkshop.mechanic.taskDetail.header

function makeState(overrides: Partial<TaskHeaderActionState> = {}): TaskHeaderActionState {
  return {
    canStart: true,
    canPause: true,
    canComplete: true,
    isNotStarted: true,
    startPending: false,
    pausePending: false,
    completePending: false,
    completeBlocked: false,
    completeBlockedStaged: false,
    ...overrides,
  }
}

function makeHandlers() {
  return {
    onStart: vi.fn<() => void>(),
    onOpenPause: vi.fn<() => void>(),
    onComplete: vi.fn<() => void>(),
  } satisfies TaskHeaderActionHandlers
}

describe('TaskHeaderActions', () => {
  it('shows or hides each action from can* flags', () => {
    const { rerender } = render(
      <TaskHeaderActions state={makeState()} handlers={makeHandlers()} />,
    )
    expect(screen.getByRole('button', { name: header.start })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: header.start })).toHaveLength(1)
    expect(screen.getByRole('button', { name: header.pause })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: header.complete })).toBeInTheDocument()

    rerender(
      <TaskHeaderActions
        state={makeState({
          canStart: false,
          canPause: false,
          canComplete: false,
        })}
        handlers={makeHandlers()}
      />,
    )
    expect(screen.queryByRole('button', { name: header.start })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: header.resume })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: header.pause })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: header.complete })).not.toBeInTheDocument()
  })

  it('uses Start vs Resume label from isNotStarted', () => {
    const { rerender } = render(
      <TaskHeaderActions state={makeState({ isNotStarted: true })} handlers={makeHandlers()} />,
    )
    expect(screen.getByRole('button', { name: header.start })).toBeInTheDocument()

    rerender(
      <TaskHeaderActions state={makeState({ isNotStarted: false })} handlers={makeHandlers()} />,
    )
    expect(screen.getByRole('button', { name: header.resume })).toBeInTheDocument()
  })

  it('disables each button while its pending flag is set', () => {
    render(
      <TaskHeaderActions
        state={makeState({
          startPending: true,
          pausePending: true,
          completePending: true,
        })}
        handlers={makeHandlers()}
      />,
    )
    expect(screen.getByRole('button', { name: header.start })).toBeDisabled()
    expect(screen.getByRole('button', { name: header.pause })).toBeDisabled()
    expect(screen.getByRole('button', { name: header.complete })).toBeDisabled()
  })

  it.each([
    ['parts desk still has to act', false, header.completeBlocked],
    ['staged: mechanic taps "Parts received"', true, header.completeBlockedStaged],
  ])('disables Complete with a reason while open parts block it: %s', (_name, completeBlockedStaged, reason) => {
    const handlers = makeHandlers()
    render(<TaskHeaderActions state={makeState({ completeBlocked: true, completeBlockedStaged })} handlers={handlers} />)

    const complete = screen.getByRole('button', { name: header.complete })
    expect(complete).toBeDisabled()
    expect(complete).not.toHaveAttribute('title')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(reason)
    expect(complete).toHaveAccessibleDescription(reason)
    expect(reason.includes('Teile erhalten')).toBe(completeBlockedStaged)
    fireEvent.click(complete)
    expect(handlers.onComplete).not.toHaveBeenCalled()
  })

  it('shows no reason line while Complete is enabled', () => {
    render(<TaskHeaderActions state={makeState()} handlers={makeHandlers()} />)
    expect(screen.getByRole('button', { name: header.complete })).toBeEnabled()
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
  })

  it('calls each handler when its button is clicked', () => {
    const handlers = makeHandlers()
    render(<TaskHeaderActions state={makeState()} handlers={handlers} />)

    fireEvent.click(screen.getByRole('button', { name: header.start }))
    fireEvent.click(screen.getByRole('button', { name: header.pause }))
    fireEvent.click(screen.getByRole('button', { name: header.complete }))

    expect(handlers.onStart).toHaveBeenCalledOnce()
    expect(handlers.onOpenPause).toHaveBeenCalledOnce()
    expect(handlers.onComplete).toHaveBeenCalledOnce()
  })
})
