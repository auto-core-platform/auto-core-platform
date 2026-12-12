import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select'

afterEach(() => cleanup())

describe('Select motion (AUT-2270)', () => {
  it('renders open, keeps its animation and switches it off under reduced motion', async () => {
    render(
      <Select defaultOpen>
        <SelectTrigger aria-label="Pick">
          <SelectValue placeholder="Pick" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="a">Option A</SelectItem>
        </SelectContent>
      </Select>,
    )


    expect(await screen.findByRole('option', { name: 'Option A' })).toBeInTheDocument()
    const content = screen.getByRole('listbox').closest('[data-state]') as HTMLElement
    expect(content.className).toContain('data-[state=open]:animate-in')
    expect(content.className).toContain('motion-reduce:data-[state=open]:animate-none')
    expect(content.className).toContain('motion-reduce:data-[state=closed]:animate-none')
  })
})
