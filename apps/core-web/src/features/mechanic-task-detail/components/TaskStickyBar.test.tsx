import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { registerGermanUiForTests } from '@/test/german-ui'
import { deWorkshop } from '@/test/de-workshop'
import type { TaskHeaderActionState } from '../task-capabilities'
import { TaskStickyBar } from './TaskStickyBar'

registerGermanUiForTests()

const header = deWorkshop.mechanic.taskDetail.header
let report: (ratio: number) => void = () => {}
let resizeHeader: () => void = () => {}
let rootMargin: string | undefined

beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        rootMargin = options?.rootMargin
        report = (ratio) =>
          act(() => callback([{ target: document.body, intersectionRatio: ratio } as unknown as IntersectionObserverEntry], this as never))
      }
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resizeHeader = () => act(() => callback())
      }
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const task = {
  taskId: 't1',
  taskTitle: 'Bremsen',
  vehicle: { id: 'v1', make: 'VW', model: 'Golf', plate: 'W-1AB' },
  lineItems: [],
  hasOpenLaborEntry: false,
  laborMinutesTotal: 36,
} as unknown as MechanicTaskDetail

const running: TaskHeaderActionState = {
  canStart: false,
  canPause: true,
  canComplete: true,
  isNotStarted: false,
  completeBlocked: false,
  completeBlockedStaged: false,
  startPending: false,
  pausePending: false,
  completePending: false,
}

function renderBar(state: Partial<TaskHeaderActionState> = {}, isDone = false, shown: MechanicTaskDetail = task) {
  const handlers = { onStart: vi.fn(), onOpenPause: vi.fn(), onComplete: vi.fn() }
  render(
    <>
      <div data-task-bar-anchor="" />
      <textarea aria-label="notes" />
      <button type="button">other</button>
      <TaskStickyBar task={shown} isDone={isDone} actionState={{ ...running, ...state }} actionHandlers={handlers} />
    </>,
  )
  return handlers
}

const bar = () => screen.queryByRole('region', { name: deWorkshop.mechanic.taskDetail.stickyBar.aria })
const button = (name: string) => screen.queryByRole('button', { name })

describe('TaskStickyBar (AUT-3211)', () => {
  it('appears only while the header is scrolled away, with plate, title, time and actions', () => {
    const handlers = renderBar()
    report(1)
    expect(bar()).toBeNull()

    report(0)
    expect(bar()).toHaveTextContent('W-1AB')
    expect(bar()).toHaveTextContent('Bremsen')
    expect(bar()).toHaveTextContent('0,6')
    fireEvent.click(button(`${header.pause}, W-1AB`)!)
    fireEvent.click(button(`${header.complete}, W-1AB`)!)
    expect(handlers.onOpenPause).toHaveBeenCalledOnce()
    expect(handlers.onComplete).toHaveBeenCalledOnce()
    expect(document.documentElement.style.getPropertyValue('--sticky-bottom-chrome-h')).toBe('4rem')

    report(1)
    expect(document.documentElement.style.getPropertyValue('--sticky-bottom-chrome-h')).toBe('')
  })

  it('offers Start as the main action of a task not started', () => {
    const handlers = renderBar({ canStart: true, canPause: false, canComplete: false, isNotStarted: true })
    report(0)
    fireEvent.click(button(`${header.start}, W-1AB`)!)
    expect(handlers.onStart).toHaveBeenCalledOnce()
    expect(button(`${header.complete}, W-1AB`)).toBeNull()
  })

  it('says why completing is blocked', () => {
    renderBar({ completeBlocked: true })
    report(0)
    expect(button(`${header.complete}, W-1AB`)).toBeDisabled()
    expect(button(`${header.complete}, W-1AB`)).toHaveAccessibleDescription(header.completeBlocked)
  })

  it('shows no action on a finished task', () => {
    renderBar({}, true)
    report(0)
    expect(bar()).toHaveTextContent('W-1AB')
    expect(screen.queryByRole('button', { name: /W-1AB/ })).toBeNull()
  })

  it('makes room while a text field has focus', () => {
    vi.useFakeTimers()
    renderBar()
    report(0)
    const notes = screen.getByRole('textbox', { name: 'notes' })
    act(() => notes.focus())
    expect(bar()).toBeNull()
    act(() => {
      notes.blur()
      vi.runAllTimers()
    })
    expect(bar()).not.toBeNull()
  })

  it('stays away until the press on a button that takes the focus from a field is released', () => {
    vi.useFakeTimers()
    renderBar()
    report(0)
    const notes = screen.getByRole('textbox', { name: 'notes' })
    const other = screen.getByRole('button', { name: 'other' })
    act(() => notes.focus())
    // Mouse: the button takes the focus while the pointer is still down.
    act(() => {
      fireEvent.pointerDown(other)
      other.focus()
    })
    expect(bar()).toBeNull()
    act(() => void vi.runAllTimers())
    expect(bar()).toBeNull()
    act(() => {
      fireEvent.pointerUp(other)
      vi.runAllTimers()
    })
    expect(bar()).not.toBeNull()

    // Touch: the pointer is already up when the focus moves, and the click still follows.
    act(() => notes.focus())
    act(() => {
      fireEvent.pointerDown(other)
      fireEvent.pointerUp(other)
      other.focus()
    })
    expect(bar()).toBeNull()
    act(() => void vi.runAllTimers())
    expect(bar()).not.toBeNull()
  })

  it('counts a running labor entry from the load of the task, not from when the bar appears', () => {
    vi.useFakeTimers()
    renderBar({}, false, { ...task, hasOpenLaborEntry: true, laborStartedAt: new Date().toISOString() })
    report(1)
    act(() => void vi.advanceTimersByTime(30 * 60_000))
    report(0)
    expect(bar()).toHaveTextContent('1,1')

    const notes = screen.getByRole('textbox', { name: 'notes' })
    act(() => notes.focus())
    act(() => {
      notes.blur()
      vi.runOnlyPendingTimers()
    })
    expect(bar()).toHaveTextContent('1,1')
  })

  it('watches from below the shell header again once that grows (offline notice)', () => {
    const shell = document.body.appendChild(document.createElement('header'))
    let height = 69
    shell.getBoundingClientRect = () => ({ height }) as DOMRect
    renderBar()
    expect(rootMargin).toBe('-69px 0px -0px 0px')
    height = 120
    resizeHeader()
    expect(rootMargin).toBe('-120px 0px -0px 0px')
    shell.remove()
  })
})
