import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ToggleGroup, ToggleGroupItem } from './toggle-group'

afterEach(cleanup)

describe('ToggleGroupItem touch targets', () => {
  it('applies max-sm:min-h-11 and pointer-coarse:min-h-11 while keeping the desktop height', () => {
    render(
      <ToggleGroup type='single' value='' aria-label='Range'>
        <ToggleGroupItem value='today'>Today</ToggleGroupItem>
      </ToggleGroup>,
    )
    expect(screen.getByRole('radio', { name: 'Today' })).toHaveClass('h-9', 'max-sm:min-h-11', 'pointer-coarse:min-h-11')
  })
})
