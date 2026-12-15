// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildTaskHeaderActionState, getTaskCapabilities } from './task-capabilities'

describe('getTaskCapabilities', () => {
  it('allows start for NOT_STARTED tasks', () => {
    expect(
      getTaskCapabilities({ taskStatus: 'NOT_STARTED', hasOpenLaborEntry: false }),
    ).toEqual({
      canStart: true,
      canPause: false,
      canComplete: false,
      isDone: false,
      isNotStarted: true,
    })
  })

  it('allows pause and complete for IN_PROGRESS tasks with open labor', () => {
    expect(
      getTaskCapabilities({ taskStatus: 'IN_PROGRESS', hasOpenLaborEntry: true }),
    ).toEqual({
      canStart: false,
      canPause: true,
      canComplete: true,
      isDone: false,
      isNotStarted: false,
    })
  })

  it('shows resume instead of pause for IN_PROGRESS tasks without open labor', () => {
    expect(
      getTaskCapabilities({ taskStatus: 'IN_PROGRESS', hasOpenLaborEntry: false }),
    ).toEqual({
      canStart: true,
      canPause: false,
      canComplete: true,
      isDone: false,
      isNotStarted: false,
    })
  })

  it('treats WAITING_PARTS as paused so the mechanic can resume', () => {
    expect(
      getTaskCapabilities({ taskStatus: 'WAITING_PARTS', hasOpenLaborEntry: false }),
    ).toMatchObject({
      canStart: true,
      canPause: false,
      canComplete: false,
      isDone: false,
    })
  })

  it('hides lifecycle actions for DONE tasks', () => {
    expect(
      getTaskCapabilities({ taskStatus: 'DONE', hasOpenLaborEntry: false }),
    ).toMatchObject({
      canStart: false,
      canPause: false,
      canComplete: false,
      isDone: true,
    })
  })
})

describe('buildTaskHeaderActionState', () => {
  it('maps capability flags and each pending flag from lifecycle', () => {
    const capabilities = getTaskCapabilities({
      taskStatus: 'IN_PROGRESS',
      hasOpenLaborEntry: true,
    })
    const state = buildTaskHeaderActionState(capabilities, {
      startTask: { isPending: true },
      pauseTask: { isPending: true },
      completeTask: { isPending: false },
    })

    expect(state).toEqual({
      canStart: capabilities.canStart,
      canPause: capabilities.canPause,
      canComplete: capabilities.canComplete,
      isNotStarted: capabilities.isNotStarted,
      startPending: true,
      pausePending: true,
      completePending: false,
      completeBlocked: false,
      completeBlockedStaged: false,
    })
  })

  it('carries the parts block into the complete button state', () => {
    const capabilities = getTaskCapabilities({ taskStatus: 'IN_PROGRESS', hasOpenLaborEntry: true })
    const pending = { isPending: false }
    const state = buildTaskHeaderActionState(
      capabilities,
      { startTask: pending, pauseTask: pending, completeTask: pending },
      true,
    )
    expect(state.canComplete).toBe(true)
    expect(state.completeBlocked).toBe(true)
  })
})
