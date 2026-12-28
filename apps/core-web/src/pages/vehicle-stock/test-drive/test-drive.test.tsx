import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { TestDriveHost } from './TestDriveDialog'
import { TestDrivePanel } from './TestDrivePanel'
import TestDrivePrintPage from './TestDrivePrintPage'
import { emptyTestDriveForm, testDriveBlock, withCustomer } from './test-drive-form'

const t = deVehicleStock.testDrive
const state = vi.hoisted(() => ({
  role: 'ADMIN',
  list: { data: undefined as unknown, isError: false },
  protocol: { data: undefined as unknown, isLoading: false },
  create: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(state.role as 'ADMIN' | 'TECH') }))
vi.mock('sonner', () => ({ toast: { error: state.toast } }))
vi.mock('@/api/vehicle-test-drives', () => ({
  useVehicleTestDrives: () => state.list,
  useVehicleTestDriveProtocol: () => state.protocol,
  useCreateVehicleTestDrive: () => ({ mutateAsync: state.create, isPending: false }),
}))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ onChange }: { onChange: (customer: unknown) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' })}>
      pick customer
    </button>
  ),
}))

const vehicle = { id: 'veh-1', stock_status: 'IN_STOCK', plate: 'W-12345' } as never
const protocol = {
  id: 'td-1', vehicleId: 'veh-1', startsAt: '2026-03-02T09:00:00.000Z', endsAt: '2026-03-02T09:30:00.000Z',
  plate: 'W-PROBE1', mileageOut: 42000, knownDamages: 'Kratzer Tür', driverName: 'Max Muster', driverCompanyName: null,
  driverAddress: 'Gasse 1, 1010 Wien', driverPhone: null, licenceChecked: true, licenceCheckedName: 'Anna Huber',
  make: 'VW', model: 'Golf', vin: 'VIN1',
  operator: { name: 'Demo GmbH', addressStreet: null, addressZip: null, addressCity: null, phone: null, email: null },
}

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>
}

function renderDialog() {
  render(
    <MemoryRouter initialEntries={['/vehicle-stock/veh-1?testDrive=1']}>
      <TestDriveHost vehicle={vehicle} />
      <LocationProbe />
    </MemoryRouter>,
  )
}

const saveButton = () => screen.getByRole('button', { name: t.save })

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  state.role = 'ADMIN'
  state.list = { data: undefined, isError: false }
  state.protocol = { data: undefined, isLoading: false }
})

describe('test drive form', () => {
  it('WHEN a company is chosen THEN the driver has to be typed', () => {
    const form = withCustomer(emptyTestDriveForm('W-1'), { id: 'c', type: 'COMPANY', company_name: 'ACME' } as never)
    expect(form.driverName).toBe('')
    expect(testDriveBlock(form)).toBe('driver')
  })

  it('WHEN the return is not after the start THEN the period blocks', () => {
    const form = withCustomer(emptyTestDriveForm('W-1'), { id: 'c', type: 'PRIVATE', first_name: 'A', last_name: 'B' } as never)
    expect(testDriveBlock({ ...form, endsAt: form.startsAt })).toBe('period')
  })
})

describe('TestDriveDialog', () => {
  it('WHEN customer and licence are given THEN saving posts the drive and opens the protocol', async () => {
    state.create.mockResolvedValue({ id: 'td-1' })
    renderDialog()
    expect(screen.getByText(t.blocked.customer)).toBeInTheDocument()
    expect(saveButton()).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'pick customer' }))
    expect(screen.getByText(t.blocked.licence)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: t.licence }))
    fireEvent.click(saveButton())
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/vehicle-stock/test-drives/td-1/print'))
    expect(state.create).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'cust-1', driverName: 'Max Muster', plate: 'W-12345', licenceChecked: true }),
    )
  })

  it('WHEN saving fails THEN the error is shown and the dialog stays', async () => {
    state.create.mockRejectedValue(new Error('boom'))
    renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'pick customer' }))
    fireEvent.click(screen.getByRole('checkbox', { name: t.licence }))
    fireEvent.click(saveButton())
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(t.failed))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('WHEN the role may not create sales THEN no dialog opens', () => {
    state.role = 'TECH'
    renderDialog()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('TestDrivePanel', () => {
  const renderPanel = () => render(<MemoryRouter><TestDrivePanel vehicleId="veh-1" /></MemoryRouter>)

  it('WHEN there is no drive THEN it says so', () => {
    state.list = { data: { data: [] }, isError: false }
    renderPanel()
    expect(screen.getByText(t.empty)).toBeInTheDocument()
  })

  it('WHEN loading fails THEN it shows an error', () => {
    state.list = { data: undefined, isError: true }
    renderPanel()
    expect(screen.getByRole('alert')).toHaveTextContent(t.loadFailed)
  })

  it('WHEN a drive exists THEN it names the driver and links the protocol, also after an erasure', () => {
    state.list = { data: { data: [protocol, { ...protocol, id: 'td-2', driverName: null }] }, isError: false }
    renderPanel()
    expect(screen.getByText('Max Muster')).toBeInTheDocument()
    expect(screen.getByText(t.erased)).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: t.protocol })[0]).toHaveAttribute('href', '/vehicle-stock/test-drives/td-1/print')
  })

  it('WHEN the role may not read sales THEN there is no panel', () => {
    state.role = 'TECH'
    renderPanel()
    expect(screen.queryByTestId('test-drive-panel')).not.toBeInTheDocument()
  })
})

describe('TestDrivePrintPage', () => {
  const renderPage = () =>
    render(
      <MemoryRouter initialEntries={['/vehicle-stock/test-drives/td-1/print']}>
        <Routes><Route path="/vehicle-stock/test-drives/:id/print" element={<TestDrivePrintPage />} /></Routes>
      </MemoryRouter>,
    )

  it('WHEN the protocol loads THEN it prints car, driver, licence check and signature lines', () => {
    state.protocol = { data: protocol, isLoading: false }
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    renderPage()
    for (const text of ['Demo GmbH', 'W-PROBE1', 'Max Muster', 'Kratzer Tür', t.print.signatureDriver, t.print.signatureDealer]) {
      expect(screen.getByText(text)).toBeInTheDocument()
    }
    expect(screen.getByText('Ja, von Anna Huber')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: t.print.print }))
    expect(print).toHaveBeenCalled()
  })

  it('WHEN the protocol is missing THEN it says so', () => {
    renderPage()
    expect(screen.getByRole('alert')).toHaveTextContent(t.print.notFound)
  })
})
