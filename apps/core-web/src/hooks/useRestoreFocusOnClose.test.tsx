import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useRestoreFocusOnClose } from './useRestoreFocusOnClose'

describe('useRestoreFocusOnClose', () => {
  it('focuses the element that had focus when it opened', async () => {
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    const { rerender } = renderHook(({ open }) => useRestoreFocusOnClose(open), { initialProps: { open: true } })
    input.blur()
    rerender({ open: false })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(document.activeElement).toBe(input)
    input.remove()
  })

  it('does nothing when only the body had focus', async () => {
    const { rerender } = renderHook(({ open }) => useRestoreFocusOnClose(open), { initialProps: { open: true } })
    rerender({ open: false })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(document.activeElement).toBe(document.body)
  })
})
