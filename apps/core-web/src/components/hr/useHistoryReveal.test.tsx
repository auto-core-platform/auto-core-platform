import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useHistoryReveal } from './useHistoryReveal'

const scrollIntoView = vi.fn()

function History({ ready = true, day = '2026-01-02', rows = true }: { ready?: boolean; day?: string; rows?: boolean }) {
  const { headingRef, historyRef, reveal } = useHistoryReveal({ employeeId: 'emp-1', day, ready })
  return (
    <>
      <button type='button' onClick={() => reveal({ employeeId: 'emp-1', day: '2026-01-02', eventId: 'b' })}>review</button>
      <h3 ref={headingRef} tabIndex={-1}>history</h3>
      <div ref={historyRef}>
        {rows ? <p data-row-id='a'>first</p> : null}
        {rows ? <p data-row-id='b'>second</p> : null}
      </div>
    </>
  )
}

describe('useHistoryReveal (AUT-3013)', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = scrollIntoView
  })

  afterEach(() => {
    cleanup()
    scrollIntoView.mockReset()
  })

  it('WHEN an entry is revealed THEN the heading has focus and only that entry is highlighted and scrolled to', () => {
    render(<History />)
    fireEvent.click(screen.getByRole('button'))

    expect(screen.getByRole('heading')).toHaveFocus()
    expect(screen.getByText('second')).toHaveAttribute('data-review-target')
    expect(screen.getByText('first')).not.toHaveAttribute('data-review-target')
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(screen.getByText('second'))
  })

  it('WHEN the history is still loading THEN it jumps once after loading', () => {
    const { rerender } = render(<History ready={false} />)
    fireEvent.click(screen.getByRole('button'))
    expect(scrollIntoView).not.toHaveBeenCalled()

    rerender(<History />)
    rerender(<History />)

    expect(screen.getByRole('heading')).toHaveFocus()
    expect(scrollIntoView).toHaveBeenCalledTimes(3)
  })

  it('WHEN another day is shown THEN nothing is highlighted', () => {
    const { rerender } = render(<History />)
    fireEvent.click(screen.getByRole('button'))

    rerender(<History day='2026-01-03' />)

    expect(screen.getByText('second')).not.toHaveAttribute('data-review-target')
  })

  it('WHEN the entry appears only much later THEN it is highlighted but the page no longer moves', () => {
    vi.useFakeTimers()
    const { rerender } = render(<History rows={false} />)
    fireEvent.click(screen.getByRole('button'))
    vi.advanceTimersByTime(10_000)

    rerender(<History />)

    expect(screen.getByText('second')).toHaveAttribute('data-review-target')
    expect(scrollIntoView.mock.contexts).toEqual([screen.getByRole('heading')])
    vi.useRealTimers()
  })
})
