import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toAccess } from '@/access/access'
import * as oldPayersApi from '@/api/vehicle-old-payers'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import deCommon from '../../../../../locales/de/common.json'
import deVehicles from '../../../../../locales/de/vehicles.json'
import OldPayersList from './OldPayersList'

vi.mock('@/api/vehicle-old-payers')
vi.mock('@/access/use-access', () => ({
  useAccess: () => toAccess({ permissions: ['vehicle.party.manage'], uiProfile: 'STANDARD', permissionsVersion: '1' }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const texts = deVehicles.oldPayers
const mutateAsync = vi.fn()
const refetch = vi.fn()

const customer = (id: string, last: string) => ({ id, type: 'PRIVATE', first_name: 'Anna', last_name: last, company_name: null })

const row = (id: string, plate: string) => ({
  party_id: id,
  vehicle_id: `veh-${id}`,
  make: 'Audi',
  model: 'A3',
  plate,
  role: 'BILL_TO',
  payer: customer('payer', 'Alt'),
  payer_since: null,
  owner: customer('owner', 'Neu'),
  owner_since: '2020-03-04',
}) as unknown as oldPayersApi.VehicleOldPayer

function renderList(state: { data?: oldPayersApi.VehicleOldPayer[]; isError?: boolean; total?: number }) {
  vi.mocked(oldPayersApi.useOldPayers).mockReturnValue({
    data: state.data ? { data: state.data, total: state.total ?? state.data.length, page: 1, limit: 25 } : undefined,
    isError: state.isError ?? false,
    refetch,
  } as unknown as ReturnType<typeof oldPayersApi.useOldPayers>)
  return render(
    <MemoryRouter>
      <EntityActionConfirmHost />
      <OldPayersList />
    </MemoryRouter>,
  )
}

const endButton = () => screen.getByRole('button', { name: texts.end })

/** The action asks first; the confirm button carries the same label. */
function endAndConfirm() {
  fireEvent.click(endButton())
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: texts.end }))
}

describe('OldPayersList (AUT-4697)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue({ ended: 2 })
    vi.mocked(oldPayersApi.useEndOldPayers).mockReturnValue({
      mutateAsync,
      isPending: false,
    } as unknown as ReturnType<typeof oldPayersApi.useEndOldPayers>)
  })
  afterEach(() => cleanup())

  it('ends several chosen payers at once after selecting all', async () => {
    renderList({ data: [row('p1', 'W 1'), row('p2', 'W 2')] })
    expect(endButton()).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(texts.endReason)
    expect(screen.getByRole('link', { name: 'Audi · A3 · W 1' })).toHaveAttribute('href', '/vehicles/veh-p1')

    fireEvent.click(screen.getByRole('checkbox', { name: texts.selectAll }))
    endAndConfirm()

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith(['p1', 'p2']))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(endButton()).toBeDisabled()
  })

  it('reports a failed correction and keeps the selection', async () => {
    mutateAsync.mockRejectedValue(new Error('boom'))
    renderList({ data: [row('p1', 'W 1')] })
    fireEvent.click(screen.getByRole('checkbox', { name: texts.select.replace('{{vehicle}}', 'Audi · A3 · W 1') }))
    endAndConfirm()

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(endButton()).toBeEnabled()
  })

  it('pages a long list and selects only the shown page', async () => {
    const rows = Array.from({ length: 25 }, (_, index) => row(`p${index}`, `W ${index}`))
    renderList({ data: rows, total: 201 })
    fireEvent.click(screen.getByRole('checkbox', { name: texts.selectAll }))
    endAndConfirm()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith(rows.map((entry) => entry.party_id)))

    fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.next }))

    expect(oldPayersApi.useOldPayers).toHaveBeenLastCalledWith(2)
    expect(screen.getByText(new RegExp(`${deCommon.dataTable.page} 2`))).toBeInTheDocument()
  })

  it('says when no car has an older payer', () => {
    renderList({ data: [] })
    expect(screen.getByText(texts.empty)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: texts.end })).not.toBeInTheDocument()
  })

  it('offers a retry when the list cannot be loaded', () => {
    renderList({ isError: true })
    expect(screen.getByRole('alert')).toHaveTextContent(texts.loadError)
    fireEvent.click(screen.getByRole('button', { name: texts.retry }))
    expect(refetch).toHaveBeenCalled()
  })
})
