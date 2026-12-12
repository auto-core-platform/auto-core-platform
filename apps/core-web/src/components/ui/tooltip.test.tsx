import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipHint } from './tooltip'

afterEach(() => {
  cleanup()
})

function renderTooltip() {
  return render(
    <TooltipHint hint="One-line help">
      <button type="button">Trigger</button>
    </TooltipHint>,
  )
}

describe('Tooltip', () => {
  it('opens on keyboard focus and describes the trigger while open', async () => {
    renderTooltip()
    const trigger = screen.getByRole('button', { name: 'Trigger' })

    act(() => trigger.focus())

    expect(await screen.findByRole('tooltip')).toHaveTextContent('One-line help')
    expect(trigger).toHaveAccessibleDescription('One-line help')
  })

  it('closes when Escape is pressed', async () => {
    renderTooltip()
    const trigger = screen.getByRole('button', { name: 'Trigger' })
    act(() => trigger.focus())
    await screen.findByRole('tooltip')

    fireEvent.keyDown(trigger, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
  })
})

describe('Tooltip motion (AUT-2270)', () => {
  it('keeps the open animation and switches it off under reduced motion', async () => {
    renderTooltip()
    act(() => screen.getByRole('button', { name: 'Trigger' }).focus())

    const content = document.querySelector('[data-radix-popper-content-wrapper] > div') as HTMLElement
    expect(await screen.findByRole('tooltip')).toBeInTheDocument()
    expect(content.className).toContain('data-[state=open]:animate-in')
    expect(content.className).toContain('motion-reduce:data-[state=open]:animate-none')
    expect(content.className).toContain('motion-reduce:data-[state=closed]:animate-none')
  })
})
