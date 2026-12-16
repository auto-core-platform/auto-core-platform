import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useFocusRescue } from './focus-rescue'

function Page({ step }: { step: 'draft' | 'issue' | 'gone' }) {
  useFocusRescue()
  return (
    <main id='main-content' tabIndex={-1}>
      <div data-testid='actions'>
        {step === 'draft' && <button type='button'>Draft</button>}
        {step === 'issue' && <button type='button'>Issue</button>}
      </div>
      <button type='button'>Other</button>
    </main>
  )
}

const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 60)))

afterEach(() => {
  document.body.innerHTML = ''
})

describe('focus rescue (AUT-2614 R25/R26)', () => {
  it('moves focus to the follow-up control when the focused button is replaced', async () => {
    const { getByText, rerender } = render(<Page step='draft' />)
    // jsdom has no layout: make elements count as visible
    Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList
    act(() => getByText('Draft').focus())
    rerender(<Page step='issue' />)
    await settle()
    expect(document.activeElement).toBe(getByText('Issue'))
    expect(document.activeElement).not.toBe(document.body)
  })

  it('falls back to #main-content when nothing focusable survives next to it', async () => {
    const { getByText, rerender, container } = render(<Page step='draft' />)
    Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList
    act(() => getByText('Draft').focus())
    rerender(<Page step='gone' />)
    await settle()
    expect(document.activeElement).not.toBe(document.body)
    expect(container.querySelector('#main-content')?.contains(document.activeElement)).toBe(true)
  })
})
