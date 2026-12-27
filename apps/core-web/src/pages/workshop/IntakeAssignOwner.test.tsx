import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deWorkshop from '../../../../../locales/de/workshop.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import * as vehiclesApi from '@/api/vehicles'
import { useIntakeAssignOwner } from './IntakeAssignOwner'

registerGermanUiForTests()

vi.mock('@/api/vehicles')
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ onChange }: { onChange: (customer: unknown) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'cust-b' })}>pick-customer</button>
  ),
}))

const mutateAsync = vi.fn()

function Harness() {
  const { openAssign, assignDialog } = useIntakeAssignOwner(vi.fn())
  return (
    <>
      <button type="button" onClick={() => openAssign({ id: 'veh-1', description: 'VW Golf' })}>open</button>
      {assignDialog}
    </>
  )
}

describe('IntakeAssignOwner (AUT-4697)', () => {
  beforeEach(() => {
    mutateAsync.mockResolvedValue({})
    vi.mocked(vehiclesApi.useUpdateVehicle).mockReturnValue({ mutateAsync } as unknown as ReturnType<typeof vehiclesApi.useUpdateVehicle>)
    vi.mocked(vehiclesApi.useVehicle).mockReturnValue({
      data: { id: 'veh-1', customer: null, inventory_role: 'CUSTOMER' },
    } as unknown as ReturnType<typeof vehiclesApi.useVehicle>)
    const party = (id: string, role: string, is_active: boolean) => ({
      id,
      role,
      is_active,
      valid_from: null,
      customer: { id: `cust-${id}`, type: 'PRIVATE', first_name: 'Erika', last_name: 'Zahlt', company_name: null },
    })
    vi.mocked(vehiclesApi.useVehicleParties).mockReturnValue({
      data: { data: [party('former', 'OWNER', false), party('party-bill', 'BILL_TO', true)] },
    } as unknown as ReturnType<typeof vehiclesApi.useVehicleParties>)
  })
  afterEach(() => cleanup())

  it('lists the payer of a car whose holder was removed and sends what is kept', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Harness />
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'open' }))
    fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))

    expect(screen.getByTestId('handover-parties')).toHaveTextContent('Erika Zahlt')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.intakeDashboard.assignAndStart }))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'veh-1', data: { customer_id: 'cust-b', keep_party_ids: ['party-bill'] } }),
    )
  })
})
