import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import { guardedNavigation } from '@/lib/navigation-guard'
import { useAutoSaveLeaveGuard } from './useAutoSaveLeaveGuard'

type Options = Parameters<typeof useAutoSaveLeaveGuard>[0]

function renderGuard(overrides: Partial<Options> = {}) {
  let pending = true
  const options: Options = {
    flush: vi.fn(async () => {
      pending = false
      return true
    }),
    hasPendingSave: () => pending,
    saveFailed: false,
    isInputInvalid: () => false,
    ...overrides,
  }
  const view = renderHook(() => useAutoSaveLeaveGuard(options), {
    wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>,
  })
  return { ...view, options }
}

async function leave(proceed: () => void) {
  await act(async () => guardedNavigation(proceed))
}

describe('useAutoSaveLeaveGuard', () => {
  it('saves the waiting change and then navigates without asking', async () => {
    const { result, options } = renderGuard()
    const proceed = vi.fn()

    await leave(proceed)

    expect(options.flush).toHaveBeenCalledTimes(1)
    expect(proceed).toHaveBeenCalledTimes(1)
    expect(result.current.dialogOpen).toBe(false)
  })

  it('asks when the change cannot be saved and navigates only on discard', async () => {
    let pending = true
    const { result } = renderGuard({
      flush: async () => {
        pending = false
        return false
      },
      hasPendingSave: () => pending,
    })
    const proceed = vi.fn()

    await leave(proceed)
    expect(result.current.dialogOpen).toBe(true)
    expect(proceed).not.toHaveBeenCalled()

    act(() => result.current.discard())
    expect(proceed).toHaveBeenCalledTimes(1)
    expect(result.current.dialogOpen).toBe(false)
  })

  it('runs only the latest of two requests made while saving', async () => {
    let pending = true
    let finish: (saved: boolean) => void = () => undefined
    renderGuard({
      flush: () =>
        new Promise<boolean>((resolve) => {
          finish = (saved) => {
            pending = false
            resolve(saved)
          }
        }),
      hasPendingSave: () => pending,
    })
    const first = vi.fn()
    const second = vi.fn()

    await leave(first)
    await leave(second)
    await act(async () => finish(true))

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('sends a waiting change when the page is about to unload', () => {
    const { options } = renderGuard()

    act(() => void window.dispatchEvent(new Event('beforeunload')))

    expect(options.flush).toHaveBeenCalledTimes(1)
  })

  it('sends nothing and asks while a date text is no date (AUT-3256)', async () => {
    const field = document.body.appendChild(document.createElement('input'))
    field.setAttribute('data-date-field', '')
    field.setAttribute('data-date-unread', '')
    const { result, options } = renderGuard()
    const proceed = vi.fn()

    act(() => void window.dispatchEvent(new Event('beforeunload')))
    await leave(proceed)

    expect(options.flush).not.toHaveBeenCalled()
    expect(proceed).not.toHaveBeenCalled()
    expect(result.current.dialogOpen).toBe(true)
    field.remove()
  })
})
