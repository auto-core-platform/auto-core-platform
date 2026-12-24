import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ContactCardMoreSection, ContactCardMoreToggle } from './CustomerContactCardMore'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function Harness() {
  const [expanded, setExpanded] = useState(false)
  return (
    <>
      <ContactCardMoreSection id='more' expanded={expanded}>
        secondary
      </ContactCardMoreSection>
      <ContactCardMoreToggle controls={['more']} expanded={expanded} onToggle={() => setExpanded(!expanded)} />
    </>
  )
}

describe('contact card "Mehr" (AUT-2837)', () => {
  it('hides the section below lg until expanded and reports the state on the button', () => {
    render(<Harness />)
    const button = screen.getByRole('button', { name: 'detail.contactMore' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveAttribute('aria-controls', 'more')
    expect(screen.getByText('secondary')).toHaveClass('max-lg:hidden')

    fireEvent.click(button)

    expect(screen.getByRole('button', { name: 'detail.contactLess' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('secondary')).not.toHaveClass('max-lg:hidden')
  })
})
