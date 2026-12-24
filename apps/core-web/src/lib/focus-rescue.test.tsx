import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { leaveField, useFocusRescue } from './focus-rescue'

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

beforeEach(() => {
  // jsdom has no layout: let every element count as visible
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(() => [{}] as unknown as DOMRectList)
})

afterEach(() => {
  // First, or the rescue of this test still acts on the page of the next one.
  cleanup()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('focus rescue (AUT-2614 R25/R26)', () => {
  it('moves focus to the follow-up control when the focused button is replaced', async () => {
    const { getByText, rerender } = render(<Page step='draft' />)
    act(() => getByText('Draft').focus())
    rerender(<Page step='issue' />)
    await settle()
    expect(document.activeElement).toBe(getByText('Issue'))
    expect(document.activeElement).not.toBe(document.body)
  })

  it('does not bring the focus back to a field that was left on purpose and then replaced by its saved version', async () => {
    function Field({ version }: { version: number }) {
      useFocusRescue()
      return (
        <main id='main-content' tabIndex={-1}>
          <div><input key={version} aria-label='Hours' onKeyDown={(event) => leaveField(event.currentTarget)} /></div>
        </main>
      )
    }
    // jsdom reports the document as focused after blur(); browsers do not, and the rescue would drop its target by that alone.
    const dropJsdomEvent = (event: FocusEvent) => { if (event.target === document) event.stopImmediatePropagation() }
    window.addEventListener('focusin', dropJsdomEvent, true)
    onTestFinished(() => window.removeEventListener('focusin', dropJsdomEvent, true))
    const { getByLabelText, rerender } = render(<Field version={1} />)
    act(() => getByLabelText('Hours').focus())
    fireEvent.keyDown(getByLabelText('Hours'), { key: 'Enter' })
    rerender(<Field version={2} />)
    await settle()
    expect(getByLabelText('Hours')).not.toHaveFocus()
  })

  it('falls back to #main-content when nothing focusable survives next to it', async () => {
    const { getByText, rerender, container } = render(<Page step='draft' />)
    act(() => getByText('Draft').focus())
    rerender(<Page step='gone' />)
    await settle()
    expect(document.activeElement).not.toBe(document.body)
    expect(container.querySelector('#main-content')?.contains(document.activeElement)).toBe(true)
  })

  it('keeps the page control while a dialog has focus and rescues to #main-content after the page vanished', async () => {
    function Host({ dialog, page }: { dialog: boolean; page: boolean }) {
      useFocusRescue()
      return (
        <>
          <main id='main-content' tabIndex={-1}>
            {page && <button type='button'>Create</button>}
          </main>
          {dialog && (
            <div role='dialog' data-state='open'>
              <button type='button'>Submit</button>
            </div>
          )}
        </>
      )
    }
    const { getByText, rerender } = render(<Host dialog={false} page />)
    act(() => getByText('Create').focus())
    rerender(<Host dialog page />)
    act(() => getByText('Submit').focus())
    // submit: the page behind is replaced while the dialog is still open
    rerender(<Host dialog page={false} />)
    await settle()
    expect(document.activeElement).toBe(getByText('Submit'))
    rerender(<Host dialog={false} page={false} />)
    // The rescue retries every 100 ms while the dialog is open, so the next look can come later than one settle().
    await vi.waitFor(() => expect(document.activeElement).toBe(document.getElementById('main-content')))
  })
})
