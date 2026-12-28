import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CustomerContactHintBadges, type CustomerContactHint } from './CustomerContactHintBadges'

registerGermanUiForTests()
afterEach(cleanup)

const hint: CustomerContactHint = { block_level: 'NONE', block_reason: null, do_not_contact: false }

describe('CustomerContactHintBadges (AUT-3681)', () => {
  it('shows the block with its reason and the contact ban', () => {
    render(<CustomerContactHintBadges hint={{ block_level: 'ALL', block_reason: 'Zahlungsausfall', do_not_contact: true }} />)
    screen.getByText('Vollsperre')
    screen.getByText('Zahlungsausfall')
    screen.getByText('Nicht kontaktieren')
  })

  it('shows the block without a reason when the API withholds it', () => {
    render(<CustomerContactHintBadges hint={{ ...hint, block_level: 'INVOICING' }} />)
    expect(screen.getByTestId('customer-contact-hint').textContent).toBe('Rechnungssperre')
  })

  it.each([hint, null, undefined])('shows nothing for %j', (value) => {
    const { container } = render(<CustomerContactHintBadges hint={value} />)
    expect(container.textContent).toBe('')
  })
})
