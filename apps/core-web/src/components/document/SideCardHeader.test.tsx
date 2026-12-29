import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SideCardContent, SideDetails, SidePanel } from './SideCardHeader'

afterEach(cleanup)

describe('side column of a document', () => {
  it('SideDetails stays closed until its title is chosen', () => {
    render(
      <SidePanel>
        <SideDetails title="Weitere Angaben" testId="more">
          <p>FIN</p>
        </SideDetails>
      </SidePanel>,
    )
    expect(screen.getByText('FIN')).not.toBeVisible()
    fireEvent.click(screen.getByText('Weitere Angaben'))
    expect(screen.getByTestId('more')).toHaveAttribute('open')
    expect(screen.getByText('FIN')).toBeVisible()
  })

  it.each([
    ['an empty list in a side column takes no room below its title', { compact: true, empty: true }, true],
    ['a list with entries shows them', { compact: true, empty: false }, false],
    ['a card of its own keeps the text of its empty state', { compact: false, empty: true }, false],
  ])('%s', (_name, props, hidden) => {
    render(<SideCardContent {...props}>Inhalt</SideCardContent>)
    expect(screen.getByText('Inhalt').classList.contains('hidden')).toBe(hidden)
  })
})
