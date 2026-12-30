import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import deWorkshop from '../../../../../locales/de/workshop.json'
import type { components } from '@/api/generated/openapi'
import type { TyreSet } from '@/api/tyre-storage'
import { fillTreads, TREAD_LABEL } from '@/features/tyre-report/tyre-report.test-helpers'
import { measurement } from '@/features/tyre-report/tyre-report.test-fixtures'
import { registerGermanUiForTests } from '@/test/german-ui'
import { LAST_LOCATION_STORAGE_KEY, seasonToStore } from './tyre-einlagern-model'
import { TyreSetEinlagernFlow } from './TyreSetEinlagernFlow'

type Measurement = components['schemas']['TyreMeasurementResponseDto']

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  createLocation: vi.fn(),
  upload: vi.fn(),
  action: vi.fn(),
  vehicleSets: { data: [] as unknown[] },
  fee: { cents: null as number | null },
  orders: [] as unknown[],
  fetching: { current: false },
  occupancy: { occupants: [] as Array<{ id: string; number: string; customerName: string }>, suggestedBinLabel: 'R-02' },
  locations: [] as Array<{ id: string; code: string; name?: string; type: string }>,
  customer: {
    id: 'cust-1', type: 'PRIVATE', first_name: 'Anna', last_name: 'Berger',
    vehicles: [{ id: 'veh-1', make: 'VW', model: 'Golf', year: 2019, plate: 'W-1130R' }],
  } as Record<string, unknown>,
}))
const e = deInventory.tyreStorage.einlagern
const occ = deInventory.tyreStorage.binOccupancy

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/tyre-storage', () => ({
  useCreateTyreSet: () => ({ mutateAsync: mocks.create, isPending: false }),
  useTyreSetAction: () => ({ mutateAsync: mocks.action, isPending: false }),
  useTyreSetsByVehicle: () => ({ data: mocks.vehicleSets }),
  useTyreBinOccupancy: () => ({ data: mocks.occupancy, isFetching: mocks.fetching.current }),
  useTyreStorageSettings: () => ({
    data: { winterSwapMonth: 10, winterSwapDay: 15, summerSwapMonth: 4, summerSwapDay: 15, storageFeeCents: mocks.fee.cents, storageFeeCurrentPeriod: '2026-W' },
  }),
  tyreStorageKeys: { all: ['tyre-sets'] },
}))
vi.mock('@/api/tyre-measurements', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/tyre-measurements')>()),
  uploadTyreStorageMedia: mocks.upload,
}))
vi.mock('@/api/customers', () => ({
  useCustomer: (id: string) => ({ data: id ? mocks.customer : undefined }),
}))
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/locations', () => ({
  useLocations: () => ({ data: mocks.locations }),
  useCreateLocation: () => ({ mutate: mocks.createLocation, isPending: false, isError: false }),
}))
vi.mock('@/api/workshop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/workshop')>()),
  useWorkshopOrders: () => ({ data: { data: mocks.orders }, isLoading: false }),
  useWorkshopOrderVatRates: (orderId: string | undefined) => ({ data: orderId ? { FEE: '20.00' } : undefined }),
}))
vi.mock('@/api/bays', () => ({ useBays: () => ({ data: { data: [] } }) }))
vi.mock('@/components/sales/CustomerSearch', () => ({ CustomerSearch: () => <div data-testid="customer-search" /> }))

registerGermanUiForTests()

const winterMeasurement: Measurement = {
  ...measurement,
  wheels: measurement.wheels.map((wheel) => ({
    ...wheel, season: 'WINTER', brand: 'Conti', model: 'WC', size: '205/55 R16', dot: '2321',
  })),
}
const storedSet: TyreSet = {
  id: 'set-1', number: 'TS-000042', customerId: 'cust-1', vehicleId: 'veh-1', siteId: 'site-1', locationId: 'rack-1',
  label: 'Winter W-1130R', season: 'WINTER', tyreCount: 4, rimType: 'NONE', status: 'ON_VEHICLE', dotCodes: [], events: [],
  latestMeasurement: winterMeasurement,
}

function Url() {
  return <output aria-label="Pfad">{useLocation().pathname}</output>
}
function renderFlow(props: Partial<React.ComponentProps<typeof TyreSetEinlagernFlow>> = {}) {
  const queryClient = new QueryClient()
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><TyreSetEinlagernFlow open onOpenChange={onOpenChange} {...props} /><Url /></MemoryRouter>
    </QueryClientProvider>,
  )
  return { onOpenChange, invalidate }
}
async function chooseRack(name: string | RegExp) {
  fireEvent.click(await screen.findByRole('combobox', { name: e.rack }))
  fireEvent.click(await screen.findByRole('option', { name }))
}
function chooseSeason(season: string) {
  fireEvent.change(screen.getByLabelText(e.season), { target: { value: season } })
}

const customerDefault = mocks.customer
beforeEach(() => {
  mocks.customer = customerDefault
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false, setPointerCapture: () => undefined, releasePointerCapture: () => undefined, scrollIntoView: () => undefined,
  })
  mocks.create.mockReset().mockResolvedValue({ id: 'new-1' })
  mocks.createLocation.mockReset()
  mocks.upload.mockReset().mockResolvedValue({ id: 'photo-1', preview_url: 'https://example.test/fl.jpg' })
  mocks.action.mockReset().mockResolvedValue({ id: 'set-1' })
  mocks.vehicleSets = { data: [] }
  mocks.fee.cents = null
  mocks.orders = []
  mocks.occupancy = { occupants: [], suggestedBinLabel: 'R-02' }
  mocks.fetching.current = false
  mocks.locations = [
    { id: 'rack-1', code: 'R1', name: 'Halle A/B & "x"', type: 'customer_storage' },
    { id: 'rack-2', code: 'R2', type: 'customer_storage' },
    { id: 'wh-1', code: 'WH', type: 'warehouse' },
  ]
  vi.mocked(toast.success).mockClear()
  vi.mocked(toast.error).mockClear()
  window.localStorage.clear()
})
afterEach(cleanup)

describe('TyreSetEinlagernFlow', () => {
  it('marks Saison, Bezeichnung and Regal as required and shows the concrete error at the field once the user edits', async () => {
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    for (const name of [e.season, e.label]) {
      expect(screen.getByLabelText(name)).toHaveAttribute('aria-required', 'true')
      expect(screen.getByText(name, { selector: 'label' })).toHaveClass("after:content-['*']")
    }
    expect(screen.getByRole('combobox', { name: e.rack })).toHaveAttribute('aria-required', 'true')
    expect(document.getElementById('einlagern-season-error')).toBeNull()
    chooseSeason('WINTER')
    await waitFor(() => expect(screen.getByLabelText(e.label)).toHaveValue('Winter W-1130R'))
    fireEvent.change(screen.getByLabelText(e.label), { target: { value: '' } })
    expect(screen.getByText(e.errors.label)).toHaveAttribute('id', 'einlagern-label-error')
    expect(screen.getByText(e.errors.rack)).toBeVisible()
    expect(screen.getByRole('button', { name: e.submit })).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(e.reason.set)
  })

  it.each([
    ['no customer_storage location', [{ id: 'wh-1', code: 'WH', type: 'warehouse' }], true],
    ['one customer_storage location', [{ id: 'rack-1', code: 'R1', type: 'customer_storage' }], false],
  ])('rack hint with %s: shown=%s', async (_name, locations, shown) => {
    mocks.locations = locations
    renderFlow({ customerId: 'cust-1' })
    await screen.findByRole('combobox', { name: e.rack })
    expect(Boolean(screen.queryByTestId('no-rack-hint'))).toBe(shown)
    if (shown) expect(screen.getByTestId('rack-create-open')).toBeVisible()
  })

  it('shows the Lagerorte link when no warehouse exists to put a rack under', async () => {
    mocks.locations = []
    renderFlow({ customerId: 'cust-1' })
    await screen.findByRole('combobox', { name: e.rack })
    expect(screen.getByRole('link', { name: deInventory.tyreStorage.actionDialog.noRackLink })).toHaveAttribute('href', '/settings/locations')
    expect(screen.queryByTestId('rack-create-open')).toBeNull()
  })

  it('creates, measures and stores the set with one request and opens the detail', async () => {
    const { onOpenChange } = renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    await waitFor(() => expect(screen.getByLabelText(e.label)).toHaveValue('Winter W-1130R'))
    expect((screen.getByLabelText(e.plannedSwapOn) as HTMLInputElement).value).toMatch(/^15\.10\.\d{4}$/)
    fillTreads('4,5')
    await chooseRack(/R2/)
    fireEvent.click(screen.getByRole('button', { name: e.submit }))

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
    const { body, idempotencyKey } = mocks.create.mock.calls[0][0]
    expect(idempotencyKey).toEqual(expect.any(String))
    expect(body).toMatchObject({
      customerId: 'cust-1', vehicleId: 'veh-1', season: 'WINTER', label: 'Winter W-1130R', locationId: 'rack-2',
      wheels: expect.arrayContaining([expect.objectContaining({ position: 'FL', season: 'WINTER', treadMiddleMm: 4.5 })]),
    })
    expect(body.wheels).toHaveLength(4)
    expect(mocks.action).not.toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalledWith(e.success)
    expect(onOpenChange).toHaveBeenCalledWith(false)
    await waitFor(() => expect(screen.getByLabelText('Pfad')).toHaveTextContent('/workshop/tyre-storage/new-1'))
    expect(window.localStorage.getItem(LAST_LOCATION_STORAGE_KEY)).toBe('rack-2')
  })

  it('sends nothing while the swap date text is no date, instead of the suggested date (AUT-3256)', async () => {
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    await waitFor(() => expect(screen.getByLabelText(e.label)).toHaveValue('Winter W-1130R'))
    fillTreads('4,5')
    await chooseRack(/R2/)
    const swap = screen.getByLabelText(e.plannedSwapOn)

    fireEvent.change(swap, { target: { value: '31.11.2026' } })
    fireEvent.click(screen.getByRole('button', { name: e.submit }))

    expect(mocks.create).not.toHaveBeenCalled()
    expect(swap).toHaveValue('31.11.2026')
    expect(swap).toHaveFocus()

    fireEvent.change(swap, { target: { value: '02.11.2026' } })
    fireEvent.click(screen.getByRole('button', { name: e.submit }))

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
    expect(mocks.create.mock.calls[0][0].body.plannedSwapOn).toBe('2026-11-02')
  })

  it('takes a wheel photo without a work order and sends its id with the wheel', async () => {
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    fillTreads('4,5')
    await chooseRack(/R2/)
    const [frontLeft] = await screen.findAllByLabelText(/Reifenfoto aufnehmen/)
    fireEvent.change(frontLeft, { target: { files: [new File(['x'], 'fl.jpg', { type: 'image/jpeg' })] } })

    expect(await screen.findByRole('img', { name: /Reifenfoto/ })).toHaveAttribute('src', 'https://example.test/fl.jpg')
    expect(mocks.upload).toHaveBeenCalledWith({ file: expect.any(File), clientUploadId: expect.any(String) })
    fireEvent.click(screen.getByRole('button', { name: e.submit }))

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
    const { wheels } = mocks.create.mock.calls[0][0].body
    expect(wheels.filter((wheel: { mediaId?: string }) => wheel.mediaId === 'photo-1')).toHaveLength(1)
  })

  it('keeps the form and the values when the photo upload fails', async () => {
    mocks.upload.mockRejectedValue(new Error('upload failed'))
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    fillTreads('4,5')
    const [frontLeft] = await screen.findAllByLabelText(/Reifenfoto aufnehmen/)
    fireEvent.change(frontLeft, { target: { files: [new File(['x'], 'fl.jpg', { type: 'image/jpeg' })] } })

    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('img', { name: /Reifenfoto/ })).toBeNull()
    expect(screen.getAllByLabelText(new RegExp(TREAD_LABEL.replace(/[()]/g, '.')))[0]).toHaveValue('4,5')
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('shows the last set of the same season as axle summary and never prefills treads', async () => {
    mocks.vehicleSets = { data: [{ ...storedSet, id: 'old-winter' }] }
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')

    const [front] = await screen.findAllByTestId('axle-detail-summary')
    expect(front).toHaveTextContent('Conti WC 205/55 R16 · DOT 2321')
    expect(within(front).getByRole('button', { name: 'ändern' })).toBeVisible()
    for (const input of screen.getAllByLabelText(/Geringste Profiltiefe/)) {
      expect(input).toHaveValue('')
    }
  })

  it('keeps the detail fields open when the user types a brand and no set was prefilled', async () => {
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    const [brand] = screen.getAllByLabelText(/Marke/)
    fireEvent.change(brand, { target: { value: 'Conti' } })
    fillTreads('4,5')
    expect(screen.queryByTestId('axle-detail-summary')).not.toBeInTheDocument()
    expect(screen.getAllByLabelText(/Marke/).length).toBeGreaterThan(0)
    expect(screen.getAllByLabelText(/Größe/).length).toBeGreaterThan(0)
  })

  it('offers no measurement discard, so the chosen season survives and every wheel is saved with it', async () => {
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    fillTreads('4,5')
    expect(screen.queryByRole('button', { name: 'Messung verwerfen' })).not.toBeInTheDocument()
    await chooseRack(/R2/)
    fireEvent.click(screen.getByRole('button', { name: e.submit }))
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
    const { body } = mocks.create.mock.calls[0][0]
    expect(body.wheels.length).toBeGreaterThan(0)
    for (const wheel of body.wheels) expect(wheel.season).toBe('WINTER')
  })

  it('does not prefill from a set of another season', async () => {
    mocks.vehicleSets = { data: [{ ...storedSet, id: 'old-summer', season: 'SUMMER' }] }
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    expect(screen.queryByTestId('axle-detail-summary')).not.toBeInTheDocument()
  })

  it('offers to store the on-vehicle set of the same season again and checks it in without creating', async () => {
    mocks.vehicleSets = { data: [storedSet] }
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    const hint = await screen.findByTestId('same-season-sets')
    expect(hint).toHaveTextContent('TS-000042')
    expect(hint).toHaveTextContent(e.sameSeason.onVehicle)
    fireEvent.click(within(hint).getByRole('button', { name: e.sameSeason.reuse }))

    expect(await screen.findByRole('button', { name: e.steps.measurement })).toHaveAttribute('aria-current', 'step')
    expect(screen.queryByLabelText(e.customer)).not.toBeInTheDocument()
    fillTreads('5')
    await chooseRack(/R2/)
    fireEvent.click(screen.getByRole('button', { name: e.submit }))
    await waitFor(() => expect(mocks.action).toHaveBeenCalledTimes(1))
    expect(mocks.action.mock.calls[0][0]).toMatchObject({ id: 'set-1', action: 'check-in' })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('starts at step 1 again when reopened after a reused set was saved', async () => {
    mocks.vehicleSets = { data: [storedSet] }
    const queryClient = new QueryClient()
    const tree = (open: boolean) => (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter><TyreSetEinlagernFlow open={open} onOpenChange={vi.fn()} customerId="cust-1" /></MemoryRouter>
      </QueryClientProvider>
    )
    const { rerender } = render(tree(true))
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    fireEvent.click(await screen.findByRole('button', { name: e.sameSeason.reuse }))
    await screen.findByRole('button', { name: e.steps.measurement })
    expect(screen.queryByLabelText(e.vehicle)).not.toBeInTheDocument()

    rerender(tree(false))
    rerender(tree(true))
    expect(await screen.findByLabelText(e.vehicle)).toBeInTheDocument()
  })

  it('warns about a stored set of the same season with its place and creates a second one only after confirmation', async () => {
    mocks.vehicleSets = { data: [{ ...storedSet, status: 'IN_STORAGE', locationCode: 'RL-A', binLabel: 'R-01' }] }
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    const hint = await screen.findByTestId('same-season-sets')
    expect(hint).toHaveTextContent('Bereits eingelagert in RL-A · R-01')
    fillTreads('4,5')
    await chooseRack(/R2/)

    const submit = screen.getByRole('button', { name: e.submit })
    expect(submit).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(e.reason.set)
    fireEvent.click(submit)
    expect(mocks.create).not.toHaveBeenCalled()

    fireEvent.click(screen.getByLabelText(e.sameSeason.confirmDuplicate))
    expect(screen.queryByTestId('disabled-reason')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: e.submit }))
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
  })

  it('shows no hint for a set of another season', async () => {
    mocks.vehicleSets = { data: [{ ...storedSet, season: 'SUMMER', status: 'IN_STORAGE' }] }
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    expect(screen.queryByTestId('same-season-sets')).not.toBeInTheDocument()
  })

  it('uses the order picker and no free text field for the workshop order', async () => {
    renderFlow({ existing: storedSet })
    expect(await screen.findByRole('combobox', { name: e.order })).toBeVisible()
    expect(screen.queryByRole('textbox', { name: new RegExp(e.order, 'i') })).not.toBeInTheDocument()
  })

  it('skips the set step for Re-Einlagern and checks the set in with its rack preselected', async () => {
    renderFlow({ existing: storedSet })
    expect(screen.queryByLabelText(e.customer)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: e.steps.measurement })).toHaveAttribute('aria-current', 'step')
    await waitFor(() => expect(screen.getByRole('combobox', { name: e.rack })).toHaveTextContent('Halle A/B & "x" · R1'))
    fillTreads('5')
    fireEvent.click(screen.getByRole('button', { name: e.submit }))
    await waitFor(() => expect(mocks.action).toHaveBeenCalledTimes(1))
    expect(mocks.action).toHaveBeenCalledWith({
      id: 'set-1', action: 'check-in', body: expect.objectContaining({ locationId: 'rack-1', wheels: expect.any(Array) }),
    })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  describe('odometer prefill from the order (AUT-2098)', () => {
    const orders = [
      { id: 'order-1', order_number: 'WO-2026-0074', odometer: 98000, status: 'INTAKE', scheduledStartAt: '2026-06-14T08:00:00.000Z', createdAt: '2026-06-01T08:00:00.000Z' },
      { id: 'order-2', order_number: 'WO-2026-0002', odometer: 112400, status: 'INTAKE', scheduledStartAt: '2026-06-15T08:00:00.000Z', createdAt: '2026-06-02T08:00:00.000Z' },
    ]
    const pick = async (number: RegExp) => {
      fireEvent.click(await screen.findByRole('combobox', { name: e.order }))
      fireEvent.click(await screen.findByRole('option', { name: number }))
    }

    it('follows the chosen order until the user types a value', async () => {
      mocks.orders = orders
      renderFlow({ existing: storedSet })
      await pick(/WO-2026-0074/)
      await waitFor(() => expect(screen.getByLabelText(e.odometer)).toHaveValue('98000'))
      await pick(/WO-2026-0002/)
      await waitFor(() => expect(screen.getByLabelText(e.odometer)).toHaveValue('112400'))
      fireEvent.change(screen.getByLabelText(e.odometer), { target: { value: '120000' } })
      await pick(/WO-2026-0074/)
      expect(screen.getByLabelText(e.odometer)).toHaveValue('120000')
    })
  })

  describe('storage fee (AUT-2099)', () => {
    const order = { id: 'order-1', order_number: 'WO-2026-0074', status: 'INTAKE', scheduledStartAt: '2026-06-14T08:00:00.000Z', createdAt: '2026-06-01T08:00:00.000Z' }

    async function pickOrderAndSave() {
      fireEvent.click(await screen.findByRole('combobox', { name: e.order }))
      fireEvent.click(await screen.findByRole('option', { name: /WO-2026-0074/ }))
    }

    it('asks via a pre-ticked box and sends the fee with the check-in of an order', async () => {
      mocks.fee.cents = 4500
      mocks.orders = [order]
      renderFlow({ existing: storedSet })
      await pickOrderAndSave()
      expect(await screen.findByRole('checkbox', { name: /Einlagerungsgebühr.*54,00 inkl\. MwSt\. \(€\s45,00 netto\)/ })).toBeChecked()
      fillTreads('5')
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(mocks.action).toHaveBeenCalledTimes(1))
      expect(mocks.action.mock.calls[0][0].body).toMatchObject({ workshopOrderId: 'order-1', billStorageFee: true })
    })

    it('leaves the order without the fee when the box is unticked', async () => {
      mocks.fee.cents = 4500
      mocks.orders = [order]
      renderFlow({ existing: storedSet })
      await pickOrderAndSave()
      fireEvent.click(await screen.findByRole('checkbox', { name: /Einlagerungsgebühr/ }))
      fillTreads('5')
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(mocks.action).toHaveBeenCalledTimes(1))
      expect(mocks.action.mock.calls[0][0].body.billStorageFee).toBeUndefined()
    })

    it('does not offer the fee without a configured fee or when the set owes none', async () => {
      mocks.orders = [order]
      const first = renderFlow({ existing: storedSet })
      await pickOrderAndSave()
      expect(screen.queryByTestId('storage-fee-option')).not.toBeInTheDocument()
      first.onOpenChange.mockClear()
      cleanup()
      mocks.fee.cents = 4500
      renderFlow({ existing: { ...storedSet, storageFeePeriod: '2026-W', storageFeeOpen: false } })
      await pickOrderAndSave()
      expect(screen.queryByTestId('storage-fee-option')).not.toBeInTheDocument()
    })
  })

  it('refetches and shows the stored result when a double tap hits 409 TYRE_SET_STATE_CHANGED', async () => {
    mocks.action.mockRejectedValue({ status: 409, data: { code: 'TYRE_SET_STATE_CHANGED' } })
    const { onOpenChange, invalidate } = renderFlow({ existing: storedSet })
    await waitFor(() => expect(screen.getByRole('combobox', { name: e.rack })).toHaveTextContent('R1'))
    fillTreads('5')
    fireEvent.click(screen.getByRole('button', { name: e.submit }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tyre-sets'] })
    expect(toast.error).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByLabelText('Pfad')).toHaveTextContent('/workshop/tyre-storage/set-1'))
  })

  it('keeps all values and names the problem on 409 TYRE_SET_IDEMPOTENCY_CONFLICT', async () => {
    mocks.create.mockRejectedValue({ status: 409, data: { code: 'TYRE_SET_IDEMPOTENCY_CONFLICT' } })
    const { onOpenChange } = renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    fillTreads('4,5')
    await chooseRack(/R2/)
    fireEvent.click(screen.getByRole('button', { name: e.submit }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Dieser Reifensatz wurde bereits mit anderen Daten gespeichert')
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByLabelText(`Vorne links ${TREAD_LABEL}`)).toHaveValue('4,5')
    expect(screen.getByLabelText(e.label)).toHaveValue('Winter W-1130R')
    expect(screen.getByRole('button', { name: e.steps.measurement })).toHaveAttribute('aria-current', 'step')
  })

  it('sends one Idempotency-Key per opened flow, also for a second attempt', async () => {
    mocks.create.mockRejectedValueOnce({ status: 500 }).mockResolvedValue({ id: 'new-1' })
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    chooseSeason('WINTER')
    fillTreads('4,5')
    await chooseRack(/R2/)
    fireEvent.click(screen.getByRole('button', { name: e.submit }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: e.submit }))
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2))
    expect(mocks.create.mock.calls[1][0].idempotencyKey).toBe(mocks.create.mock.calls[0][0].idempotencyKey)
  })

  it('disables save with the reason of the first incomplete step and does not send anything', async () => {
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    fillTreads('4,5')
    const submit = screen.getByRole('button', { name: e.submit })
    fireEvent.click(submit)
    expect(submit).toBeDisabled()
    expect(submit).not.toHaveAttribute('title')
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(e.reason.set)
    expect(submit).toHaveAccessibleDescription(e.reason.set)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('asks before discarding edits and keeps every value on Abbrechen', async () => {
    const { onOpenChange } = renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    fireEvent.change(screen.getByLabelText(e.label), { target: { value: 'Mein Satz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }))

    const alert = await screen.findByRole('alertdialog', { name: e.discard.title })
    fireEvent.click(within(alert).getByRole('button', { name: e.discard.keep }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByLabelText(e.label)).toHaveValue('Mein Satz')

    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: e.discard.confirm }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('closes without a question while nothing was edited', async () => {
    const { onOpenChange } = renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('preselects the last used rack and offers only customer storage racks', async () => {
    window.localStorage.setItem(LAST_LOCATION_STORAGE_KEY, 'rack-2')
    renderFlow({ customerId: 'cust-1' })
    await waitFor(() => expect(screen.getByRole('combobox', { name: e.rack })).toHaveTextContent('R2'))
    fireEvent.click(screen.getByRole('combobox', { name: e.rack }))
    const option = await screen.findByRole('option', { name: 'Halle A/B & "x" · R1' })
    expect(option.textContent).not.toContain('&amp;')
    expect(option.textContent).not.toContain('&quot;')
    expect(screen.queryByRole('option', { name: 'WH' })).not.toBeInTheDocument()
  })

  describe('occupied bin (AUT-2095)', () => {
    const occupiedBy = { id: 'set-4', number: 'TS-000004', customerName: 'Max Mustermann' }

    async function fillStorage(bin: string) {
      await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
      chooseSeason('WINTER')
      fillTreads('4,5')
      await chooseRack(/R2/)
      fireEvent.change(screen.getByLabelText(e.bin), { target: { value: bin } })
    }

    it('warns with the set number and blocks saving until the bin is confirmed', async () => {
      mocks.occupancy = { occupants: [occupiedBy], suggestedBinLabel: 'R-02' }
      renderFlow({ customerId: 'cust-1' })
      await fillStorage('R-01')
      expect(await screen.findByText(occ.occupied.replace('{{occupants}}', 'TS-000004 (Max Mustermann)'))).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      expect(mocks.create).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('checkbox', { name: occ.confirm }))
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
      expect(mocks.create.mock.calls[0][0].body).toMatchObject({ locationId: 'rack-2', binLabel: 'R-01' })
    })

    it('asks when the server finds the bin taken meanwhile and repeats the create with the confirmation (AUT-4187)', async () => {
      mocks.create.mockRejectedValueOnce({ status: 409, data: { code: 'TYRE_BIN_OCCUPIED', params: { bin: 'R-01', occupant: 'Huber', freeBin: 'R-05' } } })
      const { onOpenChange } = renderFlow({ customerId: 'cust-1' })
      await fillStorage('R-01')
      await waitFor(() => expect(screen.getByRole('button', { name: e.submit })).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: e.submit }))

      const ask = await screen.findByRole('alertdialog', { name: occ.takenTitle })
      expect(ask).toHaveTextContent('Fach R-01 ist gerade von Huber belegt. R-05 ist frei.')
      expect(onOpenChange).not.toHaveBeenCalled()
      fireEvent.click(within(ask).getByRole('button', { name: occ.confirm }))

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(e.success))
      const [first, second] = mocks.create.mock.calls.map(([input]) => input)
      expect(first.body).not.toHaveProperty('confirmOccupiedBin')
      expect(second.body).toMatchObject({ binLabel: 'R-01', confirmOccupiedBin: true })
      expect(second.idempotencyKey).toBe(first.idempotencyKey)
    })

    it('stores nothing and keeps the flow open when the question is declined (AUT-4187)', async () => {
      mocks.create.mockRejectedValue({ status: 409, data: { code: 'TYRE_BIN_OCCUPIED', params: { bin: 'R-01', occupant: 'Huber', freeBin: 'R-05' } } })
      const { onOpenChange } = renderFlow({ customerId: 'cust-1' })
      await fillStorage('R-01')
      await waitFor(() => expect(screen.getByRole('button', { name: e.submit })).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: e.submit }))

      const ask = await screen.findByRole('alertdialog', { name: occ.takenTitle })
      fireEvent.click(within(ask).getByRole('button', { name: 'Abbrechen' }))

      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(mocks.create).toHaveBeenCalledTimes(1)
      expect(onOpenChange).not.toHaveBeenCalled()
      expect(toast.success).not.toHaveBeenCalled()
      expect(screen.getByLabelText(e.bin)).toHaveValue('R-01')
    })

    it('sends nothing while the occupancy check of a just typed bin is still running', async () => {
      mocks.occupancy = { occupants: [occupiedBy], suggestedBinLabel: 'R-02' }
      renderFlow({ customerId: 'cust-1' })
      await fillStorage('R-01')
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      expect(mocks.create).not.toHaveBeenCalled()
      expect(await screen.findByRole('checkbox', { name: occ.confirm })).toBeInTheDocument()
      expect(mocks.create).not.toHaveBeenCalled()
    })

    it('names the running bin check under the button, then stores once when the bin is free', async () => {
      renderFlow({ customerId: 'cust-1' })
      await fillStorage('R-01')
      const submit = screen.getByRole('button', { name: e.submit })
      expect(submit).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(e.reason.binPending)
      expect(submit).toHaveAccessibleDescription(e.reason.binPending)
      await waitFor(() => expect(screen.getByRole('button', { name: e.submit })).toBeEnabled())
      expect(screen.queryByTestId('disabled-reason')).toBeNull()
      const done = screen.getByRole('button', { name: e.submit })
      fireEvent.click(done)
      fireEvent.click(done)
      await waitFor(() => expect(mocks.create).toHaveBeenCalled())
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith(e.success))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(mocks.create).toHaveBeenCalledTimes(1)
    })

    it('keeps naming the check while the occupancy response is still on its way', async () => {
      mocks.fetching.current = true
      renderFlow({ customerId: 'cust-1' })
      await fillStorage('R-01')
      await new Promise((resolve) => setTimeout(resolve, 400))
      expect(screen.getByRole('button', { name: e.submit })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(e.reason.binPending)
      expect(mocks.create).not.toHaveBeenCalled()
    })

    it('names the occupied bin under the button and stores nothing until it is confirmed', async () => {
      mocks.occupancy = { occupants: [occupiedBy], suggestedBinLabel: 'R-02' }
      renderFlow({ customerId: 'cust-1' })
      await fillStorage('R-01')
      await screen.findByRole('checkbox', { name: occ.confirm })
      await waitFor(() => expect(screen.getByTestId('disabled-reason')).toHaveTextContent(e.reason.binOccupied))
      expect(screen.getByRole('button', { name: e.submit })).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      expect(mocks.create).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('checkbox', { name: occ.confirm }))
      await waitFor(() => expect(screen.getByRole('button', { name: e.submit })).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
    })

    it('asks again when the bin changes after the confirmation', async () => {
      mocks.occupancy = { occupants: [occupiedBy], suggestedBinLabel: 'R-02' }
      renderFlow({ customerId: 'cust-1' })
      await fillStorage('R-01')
      fireEvent.click(await screen.findByRole('checkbox', { name: occ.confirm }))
      expect(screen.getByRole('checkbox', { name: occ.confirm })).toBeChecked()

      fireEvent.change(screen.getByLabelText(e.bin), { target: { value: 'R-03' } })
      await waitFor(() => expect(screen.getByRole('checkbox', { name: occ.confirm })).not.toBeChecked())
    })

    it('offers the next free bin and fills it on tap; a free bin shows no warning', async () => {
      renderFlow({ customerId: 'cust-1' })
      await fillStorage('R-01')
      fireEvent.click(await screen.findByRole('button', { name: occ.suggest.replace('{{bin}}', 'R-02') }))
      expect(screen.getByLabelText(e.bin)).toHaveValue('R-02')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.queryByRole('checkbox', { name: occ.confirm })).not.toBeInTheDocument()
    })
  })

  describe('number of wheels (AUT-4180)', () => {
    const count = deWorkshop.tyreReport.wheelCount
    const option = (value: number) => screen.getByRole('radio', { name: count.option.replace('{{value}}', String(value)) })
    const tread = (wheel: string) => screen.getByLabelText(`${wheel} ${TREAD_LABEL}`)
    const fill = (wheels: string[], value: string) => {
      for (const wheel of wheels) fireEvent.change(tread(wheel), { target: { value } })
    }
    async function openNewWinterSet() {
      renderFlow({ customerId: 'cust-1' })
      await waitFor(() => expect(screen.getByLabelText(e.vehicle)).toHaveValue('veh-1'))
      chooseSeason('WINTER')
      await waitFor(() => expect(screen.getByLabelText(e.label)).toHaveValue('Winter W-1130R'))
      await chooseRack(/R2/)
    }
    async function savedBody() {
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
      return mocks.create.mock.calls[0][0].body as components['schemas']['CreateTyreSetDto']
    }
    const positions = (body: components['schemas']['CreateTyreSetDto']) => body.wheels?.map((wheel) => wheel.position)

    it('starts with four wheels and no axle question', async () => {
      await openNewWinterSet()
      expect(option(4)).toBeChecked()
      expect(screen.queryByRole('radio', { name: count.front })).not.toBeInTheDocument()
      fill(['Vorne links', 'Vorne rechts', 'Hinten links', 'Hinten rechts'], '5')
      expect(await savedBody()).toMatchObject({ tyreCount: 4 })
    })

    it.each([
      ['front', count.front, ['Vorne links', 'Vorne rechts'], ['FL', 'FR']],
      ['rear', count.rear, ['Hinten links', 'Hinten rechts'], ['RL', 'RR']],
    ])('stores two %s wheels without values for the other two', async (_axle, axle, wheels, expected) => {
      await openNewWinterSet()
      fireEvent.click(option(2))
      expect(screen.getByRole('radio', { name: count.front })).toBeChecked()
      fireEvent.click(screen.getByRole('radio', { name: axle }))
      expect(screen.getAllByLabelText(new RegExp(TREAD_LABEL.replace(/[()]/g, '\\$&')))).toHaveLength(2)
      expect(screen.queryByRole('checkbox', { name: deWorkshop.tyreReport.rearDiffers })).not.toBeInTheDocument()
      fill(wheels, '6')
      const body = await savedBody()
      expect(body.tyreCount).toBe(2)
      expect(positions(body)).toEqual(expected)
    })

    it('stores five wheels with the spare', async () => {
      await openNewWinterSet()
      fireEvent.click(option(5))
      fill(['Vorne links', 'Vorne rechts', 'Hinten links', 'Hinten rechts', 'Reserverad'], '5')
      const body = await savedBody()
      expect(body.tyreCount).toBe(5)
      expect(positions(body)).toEqual(['FL', 'FR', 'RL', 'RR', 'SPARE'])
    })

    it('keeps typed treads while the number changes', async () => {
      await openNewWinterSet()
      fill(['Vorne links', 'Hinten links'], '3')
      fireEvent.click(option(2))
      expect(tread('Vorne links')).toHaveValue('3')
      fireEvent.click(option(5))
      expect(tread('Vorne links')).toHaveValue('3')
      expect(tread('Hinten links')).toHaveValue('3')
    })

    it('gives wheels that come back the details of the current season, not the previous ones', async () => {
      const set = (season: 'WINTER' | 'SUMMER', brand: string): TyreSet => ({
        ...storedSet, id: season, season, status: 'DISPOSED',
        latestMeasurement: { ...winterMeasurement, wheels: winterMeasurement.wheels.map((wheel) => ({ ...wheel, season, brand })) },
      })
      mocks.vehicleSets = { data: [set('WINTER', 'Winterbrand'), set('SUMMER', 'Summerbrand')] }
      await openNewWinterSet()
      fireEvent.click(option(2))
      chooseSeason('SUMMER')
      fireEvent.click(option(4))
      fill(['Vorne links', 'Vorne rechts', 'Hinten links', 'Hinten rechts'], '5')
      const body = await savedBody()
      expect(body.wheels?.map((wheel) => wheel.brand)).toEqual(Array(4).fill('Summerbrand'))
    })

    it('saves after a server error on a wheel that is then left out', async () => {
      mocks.create.mockRejectedValueOnce({
        response: { status: 400, data: { code: 'TYRE_DOT_INVALID_WEEK', params: { position: 'RL' } } },
      })
      await openNewWinterSet()
      fill(['Vorne links', 'Vorne rechts', 'Hinten links', 'Hinten rechts'], '5')
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(tread('Hinten links')).toBeEnabled())
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
      fireEvent.click(option(2))
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2))
    })

    it('sends nothing while a tread of the chosen wheels is missing', async () => {
      await openNewWinterSet()
      fireEvent.click(option(2))
      fill(['Vorne links'], '5')
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(tread('Vorne rechts')).toHaveAttribute('aria-invalid', 'true'))
      expect(mocks.create).not.toHaveBeenCalled()
    })

    it('does not ask about the season of a wheel that is no longer saved', async () => {
      const summerRear = winterMeasurement.wheels.map((wheel) => (wheel.position === 'RL' ? { ...wheel, season: 'SUMMER' as const } : wheel))
      renderFlow({ existing: { ...storedSet, latestMeasurement: { ...winterMeasurement, wheels: summerRear } } })
      await waitFor(() => expect(screen.getByRole('combobox', { name: e.rack })).toHaveTextContent('R1'))
      fireEvent.click(option(2))
      fill(['Vorne links', 'Vorne rechts'], '5')
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(mocks.action).toHaveBeenCalledTimes(1))
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    })

    it('starts a stored two-wheel set with its rear axle and checks it in with that number', async () => {
      const rear = winterMeasurement.wheels.filter((wheel) => wheel.position === 'RL' || wheel.position === 'RR')
      renderFlow({ existing: { ...storedSet, tyreCount: 2, latestMeasurement: { ...winterMeasurement, wheels: rear } } })
      await waitFor(() => expect(screen.getByRole('combobox', { name: e.rack })).toHaveTextContent('R1'))
      expect(option(2)).toBeChecked()
      expect(screen.getByRole('radio', { name: count.rear })).toBeChecked()
      fill(['Hinten links', 'Hinten rechts'], '5')
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(mocks.action).toHaveBeenCalledTimes(1))
      expect(mocks.action.mock.calls[0][0].body).toMatchObject({ tyreCount: 2 })
    })
  })

  describe('opened from a work order (AUT-4183)', () => {
    const order = { id: 'order-1', vehicleId: 'veh-1', odometer: 88000 }
    const openOrder = { id: 'order-1', order_number: 'WO-2026-0080', odometer: 88000, status: 'INTAKE', createdAt: '2026-01-01T08:00:00.000Z' }

    it('prefills order, km, season by the time of year, the only rack and its next free bin, and stores them', async () => {
      mocks.orders = [openOrder]
      mocks.locations = [{ id: 'rack-1', code: 'R1', type: 'customer_storage' }]
      renderFlow({ customerId: 'cust-1', vehicleId: 'veh-1', order })
      await waitFor(() => expect(screen.getByLabelText(e.bin)).toHaveValue('R-02'))
      expect(screen.getByLabelText(e.season)).toHaveValue(seasonToStore())
      expect(screen.getByLabelText(e.odometer)).toHaveValue('88000')
      expect(screen.getByRole('combobox', { name: e.order })).toHaveTextContent('WO-2026-0080')
      fillTreads('4,5')
      await waitFor(() => expect(screen.getByRole('button', { name: e.submit })).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: e.submit }))
      await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
      expect(mocks.create.mock.calls[0][0].body).toMatchObject({
        workshopOrderId: 'order-1', odometer: 88000, season: seasonToStore(), locationId: 'rack-1', binLabel: 'R-02',
      })
    })

    it('keeps a bin the member cleared and fills no rack while several exist', async () => {
      renderFlow({ customerId: 'cust-1', vehicleId: 'veh-1', order })
      await screen.findByRole('combobox', { name: e.rack })
      expect(screen.getByLabelText(e.bin)).toHaveValue('')
      await chooseRack(/R2/)
      await waitFor(() => expect(screen.getByLabelText(e.bin)).toHaveValue('R-02'))
      fireEvent.change(screen.getByLabelText(e.bin), { target: { value: '' } })
      expect(screen.getByLabelText(e.bin)).toHaveValue('')
    })

    it('closes an untouched dialog without asking', async () => {
      const { onOpenChange } = renderFlow({ customerId: 'cust-1', vehicleId: 'veh-1', order })
      await waitFor(() => expect(screen.getByLabelText(e.label)).not.toHaveValue(''))
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
      expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it('drops the order and its km when another vehicle is picked', async () => {
      mocks.orders = [openOrder]
      mocks.customer = { ...mocks.customer, vehicles: [{ id: 'veh-1', make: 'VW', model: 'Golf' }, { id: 'veh-2', make: 'VW', model: 'Polo' }] }
      renderFlow({ customerId: 'cust-1', vehicleId: 'veh-1', order })
      await screen.findByRole('option', { name: /Polo/ })
      mocks.orders = []
      fireEvent.change(screen.getByLabelText(e.vehicle), { target: { value: 'veh-2' } })
      expect(screen.getByLabelText(e.odometer)).toHaveValue('')
      expect(screen.getByRole('combobox', { name: e.order })).not.toHaveTextContent('WO-2026-0080')
    })
  })

  describe('opened from a vehicle (AUT-4183)', () => {
    const booked = { id: 'order-2', order_number: 'WO-LATER', odometer: 1, status: 'SCHEDULED', scheduledStartAt: '2999-01-01T08:00:00.000Z', createdAt: '2026-01-01T08:00:00.000Z' }
    const done = { id: 'order-3', order_number: 'WO-DONE', odometer: 2, status: 'INVOICED', createdAt: '2026-01-01T08:00:00.000Z' }
    const open = { id: 'order-1', order_number: 'WO-2026-0081', odometer: 98000, status: 'IN_PROGRESS', createdAt: '2026-01-01T08:00:00.000Z' }

    it('suggests the open order of the vehicle with its km, not a later booking or a billed one', async () => {
      mocks.orders = [booked, done, open]
      renderFlow({ customerId: 'cust-1', vehicleId: 'veh-1' })
      await waitFor(() => expect(screen.getByRole('combobox', { name: e.order })).toHaveTextContent('WO-2026-0081'))
      expect(screen.getByLabelText(e.odometer)).toHaveValue('98000')
    })

    it('suggests none while two orders are open and none is today', async () => {
      mocks.orders = [open, { ...open, id: 'order-4', order_number: 'WO-2026-0082' }]
      renderFlow({ customerId: 'cust-1', vehicleId: 'veh-1' })
      await waitFor(() => expect(screen.getByLabelText(e.label)).toBeInTheDocument())
      expect(screen.getByRole('combobox', { name: e.order })).not.toHaveTextContent('WO-2026')
      expect(screen.getByLabelText(e.odometer)).toHaveValue('')
    })
  })

  it('keeps every checkbox in a label with at least 44px height class', async () => {
    renderFlow({ existing: storedSet })
    for (const box of await screen.findAllByRole('checkbox')) {
      expect(box.closest('label')).toHaveClass('min-h-11')
    }
  })
})
