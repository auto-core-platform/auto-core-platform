import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deVehicles from '../../../../../locales/de/vehicles.json'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as customersApi from '@/api/customers'
import * as vehiclesApi from '@/api/vehicles'
import { findCustomerDuplicates, findCustomersByEmail } from '@/api/customer-duplicates'
import { AddVehiclePartyDialog } from '@/pages/vehicles/AddVehiclePartyDialog'
import { ChangeCustomerDialog } from '@/pages/vehicles/ChangeCustomerDialog'
import { deCustomers } from '@/test/de-customers'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { VehicleDialog } from './VehicleDialog'

registerGermanUiForTests()

const role = vi.hoisted(() => ({ current: 'SALES' }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current as FixtureRole) }))
vi.mock('@/api/vehicles')
vi.mock('@/api/customers')
vi.mock('@/api/customer-duplicates')
vi.mock('@/api/parts-pricing', () => ({ usePartsPriceGroups: () => ({ data: [] }) }))
vi.mock('@/api/labor', () => ({ useLaborPriceGroups: () => ({ data: [] }) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: role.current } }) }))
vi.mock('@/components/CapabilityGate', () => ({ CapabilityGate: ({ children }: { children: React.ReactNode }) => children }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const D = deCustomers.dialog
const created = { id: 'cust-new', type: 'PRIVATE', first_name: 'Gina', last_name: 'Ganzneu' }
const createCustomer = vi.fn()
const createVehicle = vi.fn()

const createLabel = deCustomers.search.create.replace('{{name}}', 'Ganzneu')

function searchNewName() {
  fireEvent.click(screen.getByRole('combobox', { name: /Halter|Kunde/ }))
  fireEvent.change(screen.getByPlaceholderText(deCustomers.search.searchPlaceholder), { target: { value: 'Ganzneu' } })
}

async function createFromPicker() {
  searchNewName()
  fireEvent.click(await screen.findByRole('option', { name: createLabel }))
  expect(await screen.findByLabelText(D.lastName)).toHaveValue('Ganzneu')
  fireEvent.change(screen.getByLabelText(D.firstName), { target: { value: 'Gina' } })
  fireEvent.change(screen.getByLabelText(D.phone), { target: { value: '0664 1234567' } })
  fireEvent.click(screen.getByRole('button', { name: D.createCustomer }))
}

const inRouter = (ui: React.ReactElement) => renderWithQueryClient(<MemoryRouter>{ui}</MemoryRouter>)

describe('New customer from the vehicle dialogs (AUT-3643)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    role.current = 'SALES'
    createCustomer.mockResolvedValue(created)
    for (const hook of [customersApi.useCreateCustomer, customersApi.useUpdateCustomer]) {
      vi.mocked(hook).mockReturnValue({ mutateAsync: createCustomer, isPending: false } as never)
    }
    vi.mocked(customersApi.useCustomers).mockReturnValue({ data: { data: [], meta: { total: 0 } }, isPlaceholderData: false } as never)
    vi.mocked(vehiclesApi.useCreateVehicle).mockReturnValue({ mutateAsync: createVehicle } as never)
    vi.mocked(vehiclesApi.useUpdateVehicle).mockReturnValue({ mutateAsync: vi.fn() } as never)
    vi.mocked(vehiclesApi.useAddVehicleParty).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as never)
    vi.mocked(findCustomerDuplicates).mockResolvedValue([])
    vi.mocked(findCustomersByEmail).mockResolvedValue([])
  })
  afterEach(cleanup)

  it('WHEN a new holder is created THEN they are picked, the vehicle input stays and no vehicle is sent', async () => {
    inRouter(<VehicleDialog open />)
    fireEvent.change(screen.getByLabelText(deVehicles.dialog.make), { target: { value: 'Skoda' } })

    await createFromPicker()

    await waitFor(() => expect(screen.getByRole('combobox', { name: /Halter|Kunde/ })).toHaveTextContent('Gina Ganzneu'))
    expect(createCustomer).toHaveBeenCalledWith(expect.objectContaining({ first_name: 'Gina', last_name: 'Ganzneu', phone: '0664 1234567' }))
    expect(screen.getByLabelText(deVehicles.dialog.make)).toHaveValue('Skoda')
    expect(screen.queryByText(deVehicles.dialog.modelRequired)).not.toBeInTheDocument()
    expect(createVehicle).not.toHaveBeenCalled()
  })

  it('WHEN the phone number is taken THEN the existing customer is named and nothing is created', async () => {
    vi.mocked(findCustomerDuplicates).mockResolvedValue([
      { id: 'cust-1', display_name: 'Max Mustermann', phone: '0664 1234567', vat_id: null, match_reasons: ['phone'] },
    ])
    inRouter(<VehicleDialog open />)

    await createFromPicker()

    expect(await screen.findByTestId('customer-duplicate-warning')).toHaveTextContent('Max Mustermann')
    expect(createCustomer).not.toHaveBeenCalled()
  })

  it.each([
    ['change holder', <ChangeCustomerDialog key="c" open onOpenChange={vi.fn()} selected={null} onSelect={vi.fn()} onSave={vi.fn()} validFrom="" onValidFromChange={vi.fn()} dateError={null} minDate={null} maxDate="2030-01-01" currentOwner={null} pending={false} unchanged={false} />],
    ['add party', <AddVehiclePartyDialog key="a" vehicleId="veh-1" open onOpenChange={vi.fn()} />],
  ])('WHEN "%s" finds nobody THEN the customer dialog opens with the search text', async (_name, ui) => {
    inRouter(ui)
    searchNewName()
    fireEvent.click(await screen.findByRole('option', { name: createLabel }))

    expect(await screen.findByLabelText(D.lastName)).toHaveValue('Ganzneu')
  })

  it.each([
    ['vehicle', <VehicleDialog key="v" open />],
    ['change holder', <ChangeCustomerDialog key="h" open onOpenChange={vi.fn()} selected={null} onSelect={vi.fn()} onSave={vi.fn()} validFrom="" onValidFromChange={vi.fn()} dateError={null} minDate={null} maxDate="2030-01-01" currentOwner={null} pending={false} unchanged={false} />],
    ['add party', <AddVehiclePartyDialog key="a" vehicleId="veh-1" open onOpenChange={vi.fn()} />],
  ])('WHEN the role may not create customers THEN the %s dialog offers no create entry', (_name, ui) => {
    role.current = 'TECH'
    inRouter(ui)
    searchNewName()

    expect(screen.getByText(deCustomers.search.empty)).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: createLabel })).not.toBeInTheDocument()
  })
})
