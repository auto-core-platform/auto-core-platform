import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Customer } from '@/api/types'
import { plannerCustomerDisplayName, type PlannerSearchResults } from '@/features/workshop/planner/planner-search-results'
import { PlannerSearchResultList } from './PlannerSearchResultList'

const company = { id: 'c1', type: 'COMPANY', company_name: 'Muster GmbH', first_name: '', last_name: '', phone: '+43 1 5550001' } as Customer
const phoneOnly = { id: 'c2', type: 'PRIVATE', first_name: '', last_name: '', phone: '+43 664 7770002' } as Customer
const person = { id: 'c3', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', phone: null } as unknown as Customer

describe('plannerCustomerDisplayName', () => {
  it('uses company before person, then the phone number', () => {
    expect(plannerCustomerDisplayName(company, 'Kunde ohne Namen')).toBe('Muster GmbH')
    expect(plannerCustomerDisplayName(person, 'Kunde ohne Namen')).toBe('Max Mustermann')
    expect(plannerCustomerDisplayName(phoneOnly, 'Kunde ohne Namen')).toBe('+43 664 7770002')
    expect(plannerCustomerDisplayName({ ...phoneOnly, phone: null } as unknown as Customer, 'Kunde ohne Namen')).toBe('Kunde ohne Namen')
  })
})

describe('PlannerSearchResultList', () => {
  it('titles company and phone-only hits with a name', () => {
    const results: PlannerSearchResults = {
      customers: [{ customer: company, vehicles: [] }, { customer: phoneOnly, vehicles: [] }, { customer: { ...phoneOnly, id: 'c4', phone: null } as unknown as Customer, vehicles: [] }],
      vehicles: [],
    }
    render(<PlannerSearchResultList results={results} selectedId={undefined} onSelect={vi.fn()} />)
    const rows = screen.getAllByTestId('planner-search-customer')
    expect(rows[0]).toHaveTextContent('Muster GmbH')
    expect(rows[1].querySelector('p')?.textContent?.trim()).toBe('+43 664 7770002')
    expect(rows[2].querySelector('p')?.textContent?.trim()).toBe('Kunde ohne Namen')
  })
})
