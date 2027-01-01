import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import type { WorkshopOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../../locales/de/common.json'
import { WorkshopOrderFacts } from './WorkshopOrderFacts'

const auth = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))
vi.mock('./OrderIntakeValueField', () => ({ OrderIntakeValueField: () => <span>51.200 km</span> }))
vi.mock('./OrderPickupField', () => ({ OrderPickupField: () => <span>Do., 24.12.</span> }))
vi.mock('./OrderPartyChange', () => ({ OrderPartyChange: () => null }))
vi.mock('@/api/employees', () => ({
  useEmployees: () => ({ data: { data: [{ id: 'e1', name: 'Eva Annahme', role: 'SERVICE_ADVISOR', isActive: true }] } }),
}))
const save = vi.hoisted(() => vi.fn())
vi.mock('@/api/workshop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workshop')>()),
  useUpdateWorkshopOrder: () => ({ mutateAsync: save, isPending: false }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

registerGermanUiForTests()

type Tech = Parameters<typeof WorkshopOrderFacts>[0]['tech']

const base = {
  id: 'o1',
  status: 'IN_PROGRESS',
  customer: { id: 'c1', type: 'PRIVATE', first_name: 'Erika', last_name: 'Muster', phone: '+43 660 1234567' },
  vehicle: { id: 'v1', make: 'Skoda', model: 'Skoda Octavia', year: 2020, plate: 'W-TEST 1' },
} as unknown as WorkshopOrder

function renderFacts(order: Partial<WorkshopOrder> = {}, tech: Partial<Tech> = {}) {
  return render(
    <MemoryRouter>
      <WorkshopOrderFacts order={{ ...base, ...order }} tech={{ activeMechanics: [], ...tech } as Tech} />
    </MemoryRouter>,
  )
}

const labels = () => screen.getAllByRole('term').map((el) => el.textContent)

beforeEach(() => {
  auth.role = 'SALES'
})
afterEach(cleanup)

describe('WorkshopOrderFacts', () => {
  it('answers who, which car, until when, where and by whom', () => {
    renderFacts({}, { assignedBayName: 'Bühne 2', assignedTechName: 'Anna Elektrik' })
    expect(labels()).toEqual(['Kunde', 'Fahrzeug', 'km-Stand', 'Schlüsselanhänger', 'Fertig bis', 'Bühne', 'Mechaniker', 'Serviceberater'])
    expect(screen.getByTestId('order-header-plate')).toHaveTextContent('W-TEST 1')
    expect(screen.getByText('Bühne 2')).toBeInTheDocument()
    expect(screen.getByTestId('order-fact-mechanic')).toHaveTextContent('Anna Elektrik')
  })

  it('opens the customer and the car, and calls the customer', () => {
    renderFacts()
    expect(screen.getByRole('link', { name: 'Erika Muster' })).toHaveAttribute('href', '/customers/c1')
    // The model already starts with the make: it stands there once.
    expect(screen.getByRole('link', { name: '2020 Skoda Octavia' })).toHaveAttribute('href', '/vehicles/v1')
    expect(screen.getByTestId('order-call-customer-link')).toHaveAttribute('href', 'tel:+436601234567')
  })

  it('offers the callback number beside the customer only when it is another one', () => {
    renderFacts({ callback_phone: '+43 699 11122233' })
    expect(labels().slice(0, 2)).toEqual(['Kunde', 'Rückruf unter'])
    expect(screen.getByRole('link', { name: '+43 699 11122233 anrufen' })).toHaveAttribute('href', 'tel:+4369911122233')
    expect(screen.getByTestId('order-call-customer-link')).toHaveAttribute('href', 'tel:+436601234567')
    cleanup()
    renderFacts({ callback_phone: '0660 1234567' })
    expect(screen.queryByTestId('order-fact-callback')).not.toBeInTheDocument()
  })

  it('opens the work number of the customer next to the preferred one (AUT-4905)', () => {
    renderFacts({ customer: { ...base.customer!, further_phones: [{ phone: '0316 555123', kind: 'WORK' as const, note: 'ab 17 Uhr' }] } })
    fireEvent.click(screen.getByRole('button', { name: deCommon.customerPhones.others }))
    const numbers = screen.getByRole('dialog', { name: deCommon.customerPhones.others })
    expect(numbers).toHaveTextContent('Arbeit, ab 17 Uhr')
    expect(within(numbers).getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it.each([undefined, []])('renders no extra button with one number (%o)', (further_phones) => {
    renderFacts({ customer: { ...base.customer!, further_phones } })
    expect(screen.getByTestId('order-call-customer-link')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deCommon.customerPhones.others })).not.toBeInTheDocument()
  })

  it('says dealer stock and offers no call without a customer', () => {
    renderFacts({ customer: null as never })
    expect(within(screen.getByTestId('order-fact-customer')).queryByRole('link')).not.toBeInTheDocument()
    expect(screen.queryByTestId('order-call-customer-link')).not.toBeInTheDocument()
  })

  it('keeps the key tag of an invoiced order and drops an empty one there (AUT-4041)', () => {
    renderFacts({ status: 'INVOICED', key_tag: '12' })
    expect(screen.getByTestId('order-fact-key-tag')).toBeInTheDocument()
    cleanup()
    renderFacts({ status: 'INVOICED', key_tag: null })
    expect(screen.queryByTestId('order-fact-key-tag')).not.toBeInTheDocument()
  })

  it('names the payer only when it is not the customer', () => {
    renderFacts()
    expect(screen.queryByTestId('order-fact-bill-to')).not.toBeInTheDocument()
    cleanup()
    renderFacts({ bill_to_customer_id: 'c2', bill_to_customer: { id: 'c2', type: 'COMPANY', company_name: 'Leasing Beispiel GmbH' } } as never)
    expect(screen.getByTestId('order-fact-bill-to')).toHaveTextContent('Leasing Beispiel GmbH')
  })

  it('shows on a closed order only what was set, nothing that asks for a value', () => {
    renderFacts({ status: 'INVOICED' })
    expect(labels()).toEqual(['Kunde', 'Fahrzeug', 'km-Stand'])
    cleanup()
    renderFacts({ status: 'INVOICED' }, { assignedTechName: 'Anna Elektrik', onAssignedTechChange: vi.fn() })
    expect(labels()).toEqual(['Kunde', 'Fahrzeug', 'km-Stand', 'Mechaniker'])
    expect(screen.queryByTestId('assigned-tech-select')).not.toBeInTheDocument()
  })

  it('changes the service advisor and sends the one the user saw (AUT-4906)', async () => {
    save.mockResolvedValue({})
    renderFacts({ service_advisor_id: 'e9', service_advisor_name: 'Karl Frueher', service_advisor_active: false })
    const picker = screen.getByTestId('service-advisor-select')
    expect(picker).toHaveTextContent('Karl Frueher (inaktiv)')
    fireEvent.click(picker)
    fireEvent.click(screen.getByRole('option', { name: 'Eva Annahme' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ id: 'o1', serviceAdvisorId: 'e1', expectedServiceAdvisorId: 'e9' }))
  })

  it.each([
    ['an invoiced order', { status: 'INVOICED' }, 'SALES'],
    ['a finished stock preparation', { status: 'COMPLETED', purpose: 'STOCK_PREP' }, 'SALES'],
    ['a member who may only read', {}, 'ACCOUNTING'],
  ] as const)('only names the service advisor for %s (AUT-4906)', (_case, order, role) => {
    auth.role = role
    renderFacts({ ...order, service_advisor_id: 'e1', service_advisor_name: 'Eva Annahme', service_advisor_active: true } as Partial<WorkshopOrder>)
    expect(screen.getByTestId('order-fact-service-advisor')).toHaveTextContent('Eva Annahme')
    expect(screen.queryByTestId('service-advisor-select')).not.toBeInTheDocument()
  })

  it('offers the mechanic as a choice to members who may assign one', () => {
    renderFacts({}, { onAssignedTechChange: vi.fn(), assignedTechId: null })
    expect(screen.getByTestId('assigned-tech-select')).toBeInTheDocument()
    cleanup()
    renderFacts({}, { onAssignedTechChange: undefined, assignedTechId: null })
    expect(screen.queryByTestId('assigned-tech-select')).not.toBeInTheDocument()
  })
})
