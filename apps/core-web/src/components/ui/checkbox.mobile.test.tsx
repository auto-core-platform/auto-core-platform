import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Checkbox } from './checkbox'

afterEach(cleanup)

describe('Checkbox coarse pointer hit area (AUT-2341)', () => {
  it('keeps the 16px box and adds a 44px pseudo-element hit area on coarse pointers only', () => {
    render(<Checkbox aria-label="Done" />)
    const box = screen.getByRole('checkbox', { name: 'Done' })
    expect(box).toHaveClass('h-4', 'w-4', 'pointer-coarse:relative', 'pointer-coarse:after:size-11', 'pointer-coarse:after:absolute')
    expect(box.className).not.toMatch(/(^|\s)after:/)
  })

  it('keeps the hit area when a call site passes its own className', () => {
    render(<Checkbox aria-label="Done" className="mt-1" />)
    expect(screen.getByRole('checkbox', { name: 'Done' })).toHaveClass('mt-1', 'pointer-coarse:after:size-11')
  })
})
