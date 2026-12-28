import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { DueCaseSummary, type DueCaseSummaryProps } from './DueCaseSummary'
import { deVehicles } from '@/test/de-vehicles'

const base: DueCaseSummaryProps = {
  customer: 'Example GmbH',
  contactPerson: 'Anna Alpin',
  phone: '+43 (1) 234-5',
  phoneConsentAllowed: true,
  phoneContact: 'GRANTED',
  deadlines: [],
}

const renderSummary = (props: Partial<DueCaseSummaryProps> = {}) => render(<DueCaseSummary {...base} {...props} />)

describe('DueCaseSummary (AUT-3693)', () => {
  afterEach(() => cleanup())

  it('links the number with consent and names company and contact person', () => {
    renderSummary()
    expect(screen.getByRole('link', { name: '+43 (1) 234-5' })).toHaveAttribute('href', 'tel:+4312345')
    expect(screen.getByText('Example GmbH')).toBeInTheDocument()
    expect(screen.getByText('Anna Alpin')).toBeInTheDocument()
    expect(screen.queryByText(deVehicles.pickerlDue.noConsentBadge)).not.toBeInTheDocument()
  })

  it('names a missing contact person of a company and leaves the row out for private customers', () => {
    renderSummary({ contactPerson: '' })
    expect(screen.getByText(deVehicles.dueCase.noContactPerson)).toBeInTheDocument()
    cleanup()
    renderSummary({ contactPerson: null })
    expect(screen.queryByText(deVehicles.dueCase.contactPerson)).not.toBeInTheDocument()
  })

  it('names a missing number, with and without consent', () => {
    renderSummary({ phone: '' })
    expect(screen.getByText(deVehicles.dueCase.noPhone)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    cleanup()
    renderSummary({ phone: '', phoneConsentAllowed: false })
    expect(screen.getByText(deVehicles.dueCase.noPhone)).toBeInTheDocument()
    expect(screen.getByText(deVehicles.pickerlDue.noConsentBadge)).toBeInTheDocument()
  })

  it('shows the number as text and names the missing consent', () => {
    renderSummary({ phoneConsentAllowed: false })
    expect(screen.getByText('+43 (1) 234-5')).toBeInTheDocument()
    expect(screen.getByText(deVehicles.pickerlDue.noConsentBadge)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('tells an objection from a customer who was never asked (AUT-3688)', () => {
    renderSummary({ phoneConsentAllowed: false, phoneContact: 'BLOCKED' })
    expect(screen.getByText(deVehicles.customerContact.noCall)).toBeInTheDocument()
    expect(screen.queryByText(deVehicles.pickerlDue.noConsentBadge)).not.toBeInTheDocument()
  })
})
