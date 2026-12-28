import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkshopSearchResponse } from '@/api/types'
import { deWorkshop } from '@/test/de-workshop'
import { IntakeSearchResults } from './IntakeSearchResults'

vi.mock('@/components/customers/use-overdue-customers', () => ({ useOverdueCustomers: () => new Map() }))

type Results = WorkshopSearchResponse['data']

const company = (first_name: string, last_name: string) =>
  ({ id: 'c-1', type: 'COMPANY', company_name: 'Leitner Bau GmbH', first_name, last_name }) as NonNullable<Results['vehicles'][number]['customer']>

function renderResults(customer: ReturnType<typeof company>) {
  const results = {
    vehicles: [{ id: 'v-1', year: 2020, make: 'VW', model: 'Golf', vin: 'VIN1', plate: 'W-1', customer, active_orders: [] }],
    customers: [{ ...customer, vehicles: [] }],
  } as unknown as Results
  render(<IntakeSearchResults results={results} canRegister={false} canCreateOrder={false} canAssignOwner={false} onAssignOwner={vi.fn()} onAddVehicle={vi.fn()} onService={vi.fn()} />)
}

describe('intake hit cards of a company (AUT-3687)', () => {
  afterEach(cleanup)

  it('lead with the company name and show the contact person below on both cards', () => {
    renderResults(company('Karin', 'Leitner'))

    expect(screen.getByText(deWorkshop.intakeDashboard.owner.replace('{{name}}', 'Leitner Bau GmbH'))).toBeInTheDocument()
    expect(screen.getByText('Leitner Bau GmbH')).toBeInTheDocument()
    expect(screen.getAllByTestId('intake-contact-person').map((node) => node.textContent)).toEqual(['Karin Leitner', 'Karin Leitner'])
  })

  it('add no contact line without a contact person', () => {
    renderResults(company('', ''))

    expect(screen.getByText('Leitner Bau GmbH')).toBeInTheDocument()
    expect(screen.queryByTestId('intake-contact-person')).not.toBeInTheDocument()
  })
})
