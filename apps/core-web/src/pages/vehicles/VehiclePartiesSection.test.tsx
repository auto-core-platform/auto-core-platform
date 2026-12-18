import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as vehiclesApi from '@/api/vehicles'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { Customer } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { VehiclePartiesSection } from './VehiclePartiesSection'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/vehicles')
let currentRole: FixtureRole | null = null
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(currentRole) }))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ onChange }: { onChange: (customer: unknown) => void }) => (
    <button type='button' onClick={() => onChange(pickableCustomer)}>
      pick customer
    </button>
  ),
}))

const owner = {
  id: 'cust-owner',
  type: 'PRIVATE' as const,
  company_name: null,
  first_name: 'Erika',
  last_name: 'Muster',
}
const fleet = {
  id: 'cust-fleet',
  type: 'COMPANY' as const,
  company_name: 'Beispiel GmbH',
  first_name: 'Max',
  last_name: 'Beispiel',
}
const pickableCustomer = { ...owner, id: 'cust-picked' } as unknown as Customer
const vehicleCustomer = { ...owner, id: 'cust-vehicle', first_name: 'Vera', last_name: 'Fallback' } as unknown as Customer

function party(overrides: Record<string, unknown>) {
  return {
    id: 'party-1',
    vehicle_id: 'vehicle-1',
    customer_id: owner.id,
    role: 'OWNER',
    valid_from: '2026-01-01',
    valid_to: null,
    source: 'MANUAL',
    notes: null,
    is_active: true,
    customer: owner,
    createdAt: '2026-01-01T08:00:00.000Z',
    updatedAt: '2026-01-01T08:00:00.000Z',
    ...overrides,
  }
}

const activeOwner = party({ id: 'party-owner' })
const activeDriver = party({ id: 'party-driver', role: 'DRIVER', customer_id: fleet.id, customer: fleet, valid_from: '2026-02-01' })
const endedPreviousOwner = party({
  id: 'party-prev',
  role: 'PREVIOUS_OWNER',
  customer_id: 'cust-prev',
  customer: { ...owner, id: 'cust-prev', first_name: 'Paula', last_name: 'Vorher' },
  valid_from: '2024-01-01',
  valid_to: '2025-12-31',
  is_active: false,
})

function mockParties(data: unknown[]) {
  vi.mocked(vehiclesApi.useVehicleParties).mockReturnValue({
    data: { data, suggested_bill_to: null },
    isError: false,
    isSuccess: true,
  } as unknown as ReturnType<typeof vehiclesApi.useVehicleParties>)
}

function mockRole(role: FixtureRole) {
  currentRole = role
}

function mockEnd(mutateAsync = vi.fn().mockResolvedValue({})) {
  vi.mocked(vehiclesApi.useEndVehicleParty).mockReturnValue({
    mutateAsync,
    isPending: false,
    variables: undefined,
  } as unknown as ReturnType<typeof vehiclesApi.useEndVehicleParty>)
  return mutateAsync
}

function mockAdd(mutateAsync = vi.fn().mockResolvedValue({})) {
  vi.mocked(vehiclesApi.useAddVehicleParty).mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof vehiclesApi.useAddVehicleParty>)
  return mutateAsync
}

function renderSection(vehicleCust: Customer | null = vehicleCustomer) {
  return render(
    <MemoryRouter>
      <VehiclePartiesSection vehicleId='vehicle-1' vehicleCustomer={vehicleCust} />
      <EntityActionConfirmHost />
    </MemoryRouter>,
  )
}

registerGermanUiForTests()

describe('VehiclePartiesSection', () => {
  beforeEach(() => {
    mockEnd()
    mockAdd()
    mockRole('OWNER')
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('lists a different OWNER and the other active parties once each by role', () => {
    mockParties([activeOwner, activeDriver])
    renderSection()

    expect(screen.getAllByRole('link', { name: 'Erika Muster' })).toHaveLength(1)
    expect(screen.queryByText('Hauptkontakt')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Beispiel GmbH' })).toHaveAttribute('href', '/customers/cust-fleet')
    expect(screen.getByText('Fahrer')).toBeInTheDocument()
  })

  it('does not repeat the vehicle customer as OWNER row, but keeps their other roles', () => {
    const sameOwner = party({ id: 'p-same', customer_id: 'cust-vehicle', customer: { ...owner, id: 'cust-vehicle' } })
    const sameDriver = party({ id: 'p-drv', role: 'DRIVER', customer_id: 'cust-vehicle', customer: { ...owner, id: 'cust-vehicle' } })
    mockParties([sameOwner, sameDriver])
    renderSection()

    expect(screen.queryByText('Halter')).not.toBeInTheDocument()
    expect(screen.getByText('Fahrer')).toBeInTheDocument()
  })

  it('shows no owner sentence when no active OWNER party exists', () => {
    mockParties([endedPreviousOwner])
    renderSection()

    expect(screen.queryByText(/Kein aktiver Halter hinterlegt/)).not.toBeInTheDocument()
  })

  it('keeps ended parties, previous owners included, in the collapsible history', () => {
    mockParties([activeOwner, endedPreviousOwner])
    renderSection()

    expect(screen.queryByText('Altbesitzer')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Verlauf (1)' }))

    expect(screen.getByText('Altbesitzer')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Paula Vorher' })).toBeInTheDocument()
  })

  // Regression guard (AUT-2488): no clickable "Verlauf (0)" that opens nothing.
  it('shows no history toggle when there are no ended parties', () => {
    mockParties([activeOwner])
    renderSection()

    expect(screen.queryByRole('button', { name: /^Verlauf/ })).not.toBeInTheDocument()
  })

  it('renders no card for a role without write access when nothing is left to list', () => {
    mockParties([party({ id: 'p-same', customer_id: 'cust-vehicle', customer: { ...owner, id: 'cust-vehicle' } })])
    mockRole('TECH')
    const { container } = renderSection()

    expect(container).toBeEmptyDOMElement()
  })

  it('hides add and end actions for roles without party write access', () => {
    mockParties([activeOwner, activeDriver])
    mockRole('TECH')
    renderSection()

    expect(screen.queryByRole('button', { name: 'Beteiligten hinzufügen' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Beenden' })).not.toBeInTheDocument()
  })

  it('ends an active party and reports success', async () => {
    mockParties([activeOwner, activeDriver])
    const mutateAsync = mockEnd()
    renderSection()

    const driverRow = screen.getByRole('link', { name: 'Beispiel GmbH' }).closest('tr') as HTMLElement
    fireEvent.click(within(driverRow).getByRole('button', { name: 'Beenden' }))

    const confirmation = await screen.findByRole('alertdialog')
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Beenden' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith('party-driver'))
    expect(toast.success).toHaveBeenCalledWith('Beteiligter beendet.')
  })

  it('adds a party with the chosen customer and start date', async () => {
    mockParties([activeOwner])
    const mutateAsync = mockAdd()
    renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Beteiligten hinzufügen' }))
    fireEvent.click(screen.getByRole('button', { name: 'pick customer' }))
    fireEvent.change(screen.getByLabelText('Gültig ab'), { target: { value: '2026-10-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        customer_id: 'cust-picked',
        role: 'DRIVER',
        valid_from: '2026-10-01',
      }),
    )
    expect(toast.success).toHaveBeenCalledWith('Beteiligter hinzugefügt.')
  })

  it('shows the translated API error for a future-dated owner start', async () => {
    mockParties([activeOwner])
    mockAdd(
      vi.fn().mockRejectedValue(
        Object.assign(new Error('OWNER with a future valid_from is not supported yet'), {
          data: {
            code: 'VEHICLE_PARTY_FUTURE_START_UNSUPPORTED',
            message: 'OWNER with a future valid_from is not supported yet',
          },
        }),
      ),
    )
    renderSection()

    fireEvent.click(screen.getByRole('button', { name: 'Beteiligten hinzufügen' }))
    fireEvent.click(screen.getByRole('button', { name: 'pick customer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/können noch nicht in der Zukunft beginnen/)
  })

  it('offers no Beenden for the Halter row and no Halter role when adding (AUT-1755)', () => {
    mockParties([activeOwner, activeDriver])
    renderSection()

    expect(screen.getAllByRole('button', { name: 'Beenden' })).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Beteiligten hinzufügen' }))
    const roleSelect = screen.getByRole('combobox', { name: 'Rolle' })
    fireEvent.keyDown(roleSelect, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: 'Fahrer' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Halter' })).not.toBeInTheDocument()
  })

  // Regression guard (AUT-1111): helper subtitle under Beteiligte violates Kompakte Texte.
  it('omits the explanatory subtitle while keeping the section title and add action', () => {
    mockParties([activeOwner])
    renderSection()

    expect(screen.getByText('Beteiligte')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Beteiligten hinzufügen' })).toBeInTheDocument()
    expect(
      screen.queryByText('Halter, Fahrer, Rechnungsempfänger und weitere Beteiligte mit Gültigkeitszeitraum.'),
    ).not.toBeInTheDocument()
  })

  // Regression guard (AUT-1112): empty active parties section has no sentence.
  it('leaves active parties silently empty without "Keine aktiven Beteiligten."', () => {
    mockParties([])
    renderSection()

    expect(screen.getByText('Beteiligte')).toBeInTheDocument()
    expect(screen.queryByText('Keine aktiven Beteiligten.')).not.toBeInTheDocument()
  })
})
