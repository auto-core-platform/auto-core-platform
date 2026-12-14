import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { InfoHint } from './info-hint'

afterEach(() => {
  cleanup()
})

function renderHint() {
  return render(
    <InfoHint label="More info">Hint text</InfoHint>,
  )
}

describe('InfoHint', () => {
  it('has an accessible name and a 44px phone tap target below sm', () => {
    renderHint()
    const trigger = screen.getByRole('button', { name: 'More info' })

    expect(trigger.className).toContain('min-h-11')
    expect(trigger.className).toContain('min-w-11')
    expect(trigger.className).toContain('-m-3.5')
    expect(trigger.className).toContain('sm:m-0')
  })

  it('keeps a 44px target on coarse pointers at and above sm (tablet touch, AUT-2288)', () => {
    renderHint()
    const trigger = screen.getByRole('button', { name: 'More info' })

    expect(trigger.className).toContain('sm:pointer-coarse:min-h-11')
    expect(trigger.className).toContain('sm:pointer-coarse:min-w-11')
    expect(trigger.className).toContain('sm:pointer-coarse:-m-3.5')
  })

  it('opens on click, closes on Escape and returns focus to the trigger', async () => {
    renderHint()
    const trigger = screen.getByRole('button', { name: 'More info' })
    act(() => trigger.focus())

    // jsdom does not turn Enter/Space into a click; the real keyboard path is covered in e2e/info-hint.spec.ts.
    fireEvent.click(trigger)
    const popover = await screen.findByRole('dialog')
    expect(popover).toHaveTextContent('Hint text')

    fireEvent.keyDown(popover, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
  })

  it('closes on outside click', async () => {
    render(
      <>
        <button type="button">Outside</button>
        <InfoHint label="More info">Hint text</InfoHint>
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'More info' }))
    await screen.findByRole('dialog')
    // Radix arms its outside-press listener on the next tick.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })

    const outside = screen.getByRole('button', { name: 'Outside' })
    fireEvent.pointerDown(outside, { pointerType: 'mouse', button: 0 })
    fireEvent.pointerUp(outside, { pointerType: 'mouse', button: 0 })
    fireEvent.click(outside)

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('shows the same text as a tooltip on keyboard focus', async () => {
    renderHint()
    const trigger = screen.getByRole('button', { name: 'More info' })

    act(() => trigger.focus())

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Hint text')
  })

  it('shows the tooltip on hover', async () => {
    renderHint()
    fireEvent.pointerMove(screen.getByRole('button', { name: 'More info' }), { pointerType: 'mouse' })

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Hint text')
  })
})
