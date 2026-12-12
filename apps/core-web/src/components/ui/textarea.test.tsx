import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Textarea } from './textarea'

afterEach(cleanup)

describe('Textarea (AUT-2267)', () => {
  it('uses mobile sizing, min height and auto-grow with a ~10 line cap', () => {
    render(<Textarea aria-label="Note" />)
    const el = screen.getByLabelText('Note')
    expect(el).toHaveClass('text-base', 'md:text-sm', 'min-h-11', 'field-sizing-content', 'max-h-60', 'overflow-y-auto')
  })

  it('scrolls inside beyond the cap and keeps long text reachable', () => {
    const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n')
    render(<Textarea aria-label="Note" defaultValue={long} />)
    const el = screen.getByLabelText('Note') as HTMLTextAreaElement
    expect(el).toHaveClass('max-h-60', 'overflow-y-auto')
    expect(el.value).toBe(long)
  })

  it.each([[undefined, '3'], [5, '5']])('keeps a rows fallback (rows=%s -> %s)', (rows, expected) => {
    render(<Textarea aria-label="Note" rows={rows} />)
    expect(screen.getByLabelText('Note')).toHaveAttribute('rows', expected)
  })

  it('styles aria-invalid with the destructive border', () => {
    render(<Textarea aria-label="Note" aria-invalid="true" />)
    expect(screen.getByLabelText('Note')).toHaveClass('aria-[invalid=true]:border-destructive')
  })
})
