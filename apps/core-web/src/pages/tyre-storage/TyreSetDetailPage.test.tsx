import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { TyreSet } from '@/api/tyre-storage'
import { measurement } from '@/features/tyre-report/tyre-report.test-fixtures'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { changeUiLanguage } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../locales/de/common.json'
import deInventory from '../../../../../locales/de/inventory.json'
import deEnums from '../../../../../locales/de/enums.json'
import TyreSetDetailPage from './TyreSetDetailPage'
import type { FixtureRole } from '@/access/role-permissions'

const state = vi.hoisted(() => ({
  role: 'ADMIN' as FixtureRole | null,
  tyreSet: {} as TyreSet,
  isLoading: false,
  isError: false,
  error: null as unknown,
  elsewhere: [] as object[],
  elsewhereFailed: false,
  qrEnabled: false,
  photos: undefined as { id: string; preview_url: string | null }[] | undefined,
  sites: [] as { id: string; code: string; name: string; legalEntityId: string }[],
}))
const { useLocations, refetch } = vi.hoisted(() => ({ useLocations: vi.fn(() => ({ data: [] })), refetch: vi.fn() }))
vi.mock('@/api/tyre-storage-customer-informed', () => ({ useMarkCustomerInformed: () => ({ mutate: vi.fn(), isPending: false }) }))
const { useElsewhere, retryElsewhere } = vi.hoisted(() => ({ useElsewhere: vi.fn(), retryElsewhere: vi.fn() }))
vi.mock('@/api/tyre-storage-elsewhere', () => ({ useTyreSetsElsewhere: useElsewhere }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(state.role) }))
vi.mock('@/api/sites', () => ({ useMySites: () => ({ data: state.sites }) }))
vi.mock('@/api/tyre-storage', () => ({
  useTyreSet: () => ({ data: state.isError || state.isLoading ? undefined : state.tyreSet, isLoading: state.isLoading, isError: state.isError, error: state.error, refetch }),
  useTyreSetAction: () => ({ mutateAsync: vi.fn().mockResolvedValue({}), isPending: false }),
  useCreateTyreSet: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTyreSetsByVehicle: () => ({ data: { data: [] } }),
  useTyreStorageSettings: () => ({ data: undefined }),
  useTyreBinOccupancy: () => ({ data: undefined }),
  tyreStorageKeys: { all: ['tyre-sets'] },
  useUpdateTyreSet: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/features/tyre-storage/receipt/use-tyre-receipt-enabled', () => ({ useTyreReceiptEnabled: () => false }))
vi.mock('@/features/tyre-qr/use-tyre-qr-scan-enabled', () => ({ useTyreQrScanEnabled: () => state.qrEnabled }))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ user: { displayName: 'Sara Berater' } }) }))
vi.mock('@/api/tyre-disposal', () => ({
  useTyreDisposal: () => ({ data: undefined, isError: false, refetch: vi.fn() }),
  useDisposeTyreSet: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUploadTyreSetDocument: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTyreDisposalStep: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/api/tyre-measurements', () => ({ useTyreSetMediaList: () => ({ data: state.photos }) }))
vi.mock('@/api/locations', () => ({ useLocations }))
vi.mock('@/api/workshop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/workshop')>()
  return { ...actual, useWorkshopOrders: () => ({ data: { data: [] }, isLoading: false }) }
})
vi.mock('@/api/bays', () => ({ useBays: () => ({ data: { data: [] } }) }))
registerGermanUiForTests()
afterEach(cleanup)
beforeEach(() => {
  useLocations.mockClear()
  refetch.mockReset()
  state.isLoading = false
  state.isError = false
  state.error = null
  state.elsewhere = []
  state.elsewhereFailed = false
  retryElsewhere.mockReset()
  useElsewhere.mockReset()
  useElsewhere.mockImplementation(() => ({
    data: state.elsewhereFailed ? undefined : { activeSiteName: 'Graz', total: state.elsewhere.length, data: state.elsewhere },
    isLoading: false,
    isError: state.elsewhereFailed,
    refetch: retryElsewhere,
  }))
  state.qrEnabled = false
  state.photos = undefined
  state.role = 'ADMIN'
  state.sites = [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }]
  state.tyreSet = {
    id: 'set-1', number: 'TS-000042', customerId: 'customer-1', vehicleId: 'vehicle-1', siteId: 'site-1', locationId: 'rack-1',
    label: 'Winter', season: 'WINTER', tyreCount: 4, rimType: 'NONE', status: 'IN_STORAGE', dotCodes: [], events: [],
  }
})

const MORE = deInventory.tyreStorage.disposal.more
/** Radix opens its menu on the keyboard in jsdom; "Entsorgen" lives behind "Mehr" (AUT-4168). */
async function openMoreMenu() {
  fireEvent.keyDown(await screen.findByRole('button', { name: MORE }), { key: 'Enter' })
  return screen.findByRole('menuitem', { name: deInventory.actions.dispose })
}

function UrlState() {
  const location = useLocation()
  return <output aria-label="Current URL">{location.search}</output>
}
function renderPage(search = '') {
  return render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[`/workshop/tyre-storage/set-1${search}`]}>
    <Routes><Route path="/workshop/tyre-storage/:id" element={<><TyreSetDetailPage /><UrlState /></>} /></Routes>
  </MemoryRouter></QueryClientProvider>)
}

describe('TyreSetDetailPage', () => {
  it.each([
    ['preparedSince', 'preparedSince'],
    ['returnedToShelfAt', 'returnedToShelf'],
  ] as const)('WHEN the set has %s THEN the storage card says so (AUT-4198)', async (field, key) => {
    state.tyreSet[field] = '2026-01-02T10:00:00Z'
    renderPage()
    const label = deInventory.tyreStorage.detail[key].split(':')[0]
    expect(await screen.findByText(new RegExp(`^${label}:`))).toBeVisible()
  })

  it('WHEN the set was never prepared THEN neither staging line shows (AUT-4198)', async () => {
    renderPage()
    await screen.findByText(deInventory.tyreStorage.detail.storageTitle)
    expect(screen.queryByText(/Bereitgestellt seit|Zurückgestellt/)).not.toBeInTheDocument()
  })

  it('shows a localized error instead of endless loading and retries the failed request', async () => {
    state.isError = true
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('Ein unerwarteter Fehler ist aufgetreten.')
    expect(screen.queryByText(deInventory.tyreStorage.detail.loading)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalledOnce()
  })

  it('says an unknown set does not exist, links back to the list and offers no retry (AUT-4189)', async () => {
    state.isError = true
    state.error = { status: 404 }
    renderPage()
    expect(await screen.findByText(deInventory.tyreStorage.notFound.title)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: deInventory.tyreStorage.notFound.back })).toHaveAttribute('href', '/workshop/tyre-storage')
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Ein unerwarteter Fehler/)).not.toBeInTheDocument()
  })

  it('says where a set of another site lies instead of calling it gone (AUT-4189)', async () => {
    state.isError = true
    state.error = { status: 404 }
    state.elsewhere = [{ id: 'set-1', label: 'Winterreifen Octavia', siteName: 'Wien', status: 'IN_STORAGE', locationCode: 'RL-A', binLabel: '02' }]
    renderPage()
    expect(await screen.findByText('Dieser Satz liegt in Wien')).toBeInTheDocument()
    expect(screen.getByText('Winterreifen Octavia, RL-A · 02')).toBeInTheDocument()
    expect(screen.queryByText(deInventory.tyreStorage.notFound.title)).not.toBeInTheDocument()
    expect(useElsewhere).toHaveBeenLastCalledWith({ id: 'set-1' })
  })

  it('does not call a set gone when the lookup at other sites failed, and retries it (AUT-4189)', async () => {
    state.isError = true
    state.error = { status: 404 }
    state.elsewhereFailed = true
    renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('Ein unerwarteter Fehler ist aufgetreten.')
    expect(screen.queryByText(deInventory.tyreStorage.notFound.title)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(retryElsewhere).toHaveBeenCalledOnce()
    expect(refetch).not.toHaveBeenCalled()
  })

  it('asks a technician nothing about other sites (AUT-4189)', async () => {
    state.isError = true
    state.error = { status: 404 }
    state.role = 'TECH'
    renderPage()
    expect(await screen.findByText(deInventory.tyreStorage.notFound.title)).toBeInTheDocument()
    expect(useElsewhere).toHaveBeenLastCalledWith(null)
  })

  it('renders DetailSkeleton immediately while the request is pending (AUT-1114)', async () => {
    state.isLoading = true
    const { container } = renderPage()
    const loadingText = await screen.findByText(deInventory.tyreStorage.detail.loading)
    expect(loadingText).toHaveClass('sr-only')
    expect(loadingText.closest('[role="status"]')).toHaveAttribute('aria-busy', 'true')
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument()
  })

  it('labels a NEW set from the tyre-set status key so a generic NEW copy cannot leak into the badge (AUT-852)', async () => {
    state.tyreSet.status = 'NEW'
    renderPage()
    expect(await screen.findByText(deEnums.tyreSetStatus.NEW)).toBeVisible()
  })

  it('AUT-4181: names both axles in the head and on every print label', async () => {
    Object.assign(state.tyreSet, { brand: 'Conti · Michelin', dimension: '205/55 R16 · 225/50 R17' })
    renderPage()
    const line = 'VA Conti 205/55 R16 · HA Michelin 225/50 R17'
    expect(await screen.findByTestId('tyre-set-axle-spec')).toHaveTextContent(line)
    const labels = [...document.querySelectorAll('.tyre-set-print-label')]
    expect(labels).toHaveLength(4)
    for (const label of labels) expect(label).toHaveTextContent(line)
    expect(screen.getByTestId('tyre-set-recorded-data')).toHaveTextContent('VA 205/55 R16 · HA 225/50 R17')
    expect(screen.queryByTestId('tyre-set-season-mismatch')).not.toBeInTheDocument()
  })

  it('AUT-4181: points at a wheel whose season differs from the set', async () => {
    state.tyreSet.latestMeasurement = {
      ...measurement,
      wheels: measurement.wheels.map((wheel) => ({ ...wheel, season: wheel.position === 'RL' ? 'SUMMER' : 'WINTER' })),
    }
    renderPage()
    expect(await screen.findByTestId('tyre-set-season-mismatch')).toHaveTextContent('Abweichende Saison – HL: Sommer')
  })

  it('renders the latest evaluated measurement instead of the empty state', async () => {
    state.tyreSet.latestMeasurement = measurement
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Reifengutachten' })).toBeVisible()
    expect(screen.getByRole('article', { name: 'Vorne links' })).toHaveTextContent('3,5 mm')
    expect(screen.queryByText('Noch keine Reifenmessung vorhanden.')).not.toBeInTheDocument()
  })

  it('WHEN the customer has a further number THEN it is one click away as a call link (AUT-4905)', async () => {
    Object.assign(state.tyreSet, {
      customerPhone: '+436641234567', customerFurtherPhones: [{ phone: '0316 555123', kind: 'WORK', note: null }],
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: deCommon.customerPhones.others }))
    expect(screen.getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it('WHEN the set has customer, vehicle, phone and an order event THEN each is a link (AUT-2101)', async () => {
    Object.assign(state.tyreSet, {
      customerName: 'Markus Gruber', vehiclePlate: 'G-482UA', customerPhone: '+436641234567',
      events: [{ id: 'ev-1', eventType: 'CHECK_OUT', occurredAt: '2026-01-02T10:00:00Z', workshopOrderId: 'wo-9', note: null }],
    })
    renderPage()
    expect(await screen.findByRole('link', { name: 'Markus Gruber' })).toHaveAttribute('href', '/customers/customer-1')
    expect(screen.getByRole('link', { name: 'G-482UA' })).toHaveAttribute('href', '/vehicles/vehicle-1')
    expect(screen.getByRole('link', { name: '+436641234567' })).toHaveAttribute('href', 'tel:+436641234567')
    expect(screen.getByRole('link', { name: deInventory.tyreStorage.detail.openOrder })).toHaveAttribute('href', '/workshop/orders/wo-9')
  })

  it('WHEN no vehicle, phone or order exists THEN plain text without links (AUT-2101)', async () => {
    Object.assign(state.tyreSet, { customerName: 'Markus Gruber', vehicleId: undefined, vehiclePlate: null, customerPhone: null })
    renderPage()
    expect(await screen.findByText(deInventory.shared.noVehicle)).toBeVisible()
    expect(screen.queryByRole('link', { name: deInventory.tyreStorage.detail.openOrder })).not.toBeInTheDocument()
    expect(document.querySelector('a[href^="tel:"]')).toBeNull()
  })

  it('WHEN the API omits the customer fields (TECH) THEN no customer link, no stray separator, number and plate stay (AUT-2493)', async () => {
    state.role = 'TECH'
    Object.assign(state.tyreSet, { customerId: undefined, customerName: undefined, customerPhone: undefined, customerEmail: undefined, vehiclePlate: 'G-482UA' })
    renderPage()
    const records = await screen.findByTestId('tyre-set-linked-records')
    expect(within(records).getByRole('link', { name: 'G-482UA' })).toHaveAttribute('href', '/vehicles/vehicle-1')
    expect(within(records).queryByRole('link', { name: /customers/ })).not.toBeInTheDocument()
    expect(document.querySelector('a[href^="/customers/"]')).toBeNull()
    expect(document.querySelector('a[href^="tel:"]')).toBeNull()
    expect(records.firstElementChild?.getAttribute('aria-hidden')).not.toBe('true')
    expect(screen.getAllByText(/TS-000042/).length).toBeGreaterThan(0)
  })

  it('shows the counter photo of a wheel stored at Einlagern in the report (AUT-2102)', async () => {
    state.tyreSet.latestMeasurement = { ...measurement, wheels: [{ ...measurement.wheels[0], mediaId: 'photo-1' }, ...measurement.wheels.slice(1)] }
    state.photos = [{ id: 'photo-1', preview_url: 'https://example.test/fl.jpg' }]
    renderPage()
    expect(await screen.findByRole('img', { name: /Reifenfoto/ })).toHaveAttribute('src', 'https://example.test/fl.jpg')
  })

  it('shows no photo when the wheel has none (AUT-2102)', async () => {
    state.tyreSet.latestMeasurement = measurement
    state.photos = []
    renderPage()
    expect(await screen.findByRole('heading', { name: 'Reifengutachten' })).toBeVisible()
    expect(screen.queryByRole('img', { name: /Reifenfoto/ })).not.toBeInTheDocument()
  })

  it('AUT-2449: WHEN the set is unmeasured THEN one concise notice shows, not a second empty sentence', async () => {
    renderPage()
    expect(await screen.findByText(deInventory.tyreStorage.detail.recorded.source)).toBeVisible()
    expect(screen.queryByText('Noch keine Reifenmessung vorhanden.')).not.toBeInTheDocument()
  })

  function evaluation(status: 'GOOD' | 'RECOMMENDED' | 'URGENT', reasonCodes: string[] = [], dot: { ageMonths: number | null; minimumAgeMonths?: number; productionWeek: number; productionYear: number | null } | null = null) {
    return { status, reasonCodes, dot } as unknown as NonNullable<TyreSet['recordedEvaluation']>[string]
  }

  it('shows recorded set data with backend-evaluated badges when no measurement exists (AUT-2091)', async () => {
    Object.assign(state.tyreSet, {
      rimType: 'STEEL', brand: 'Michelin', model: 'Primacy 4+', dimension: '205/55 R16', dotCodes: ['2423', '1012'],
      treadDepthMm: { FL: 3.2, FR: 3.2, RL: 6, RR: 1.2 }, conditionNotes: 'Profil knapp, Erneuerung empfehlen',
      recordedEvaluation: {
        FL: evaluation('URGENT', [], { ageMonths: 30, productionWeek: 24, productionYear: 2023 }), FR: evaluation('RECOMMENDED'),
        RL: evaluation('GOOD'), RR: evaluation('URGENT', ['DOT_REPLACEMENT_RECOMMENDED'], { ageMonths: 150, productionWeek: 10, productionYear: 2012 }),
      },
    })
    renderPage()
    const card = within(await screen.findByTestId('tyre-set-recorded-data'))
    expect(card.getByText('Michelin Primacy 4+')).toBeVisible()
    expect(card.getByText('2423 · 30 Monate')).toBeVisible()
    expect(card.getByText('1012 · 150 Monate')).toBeVisible()
    expect(card.getAllByText('Austausch empfohlen')).toHaveLength(1)
    expect(card.getByText('Stahlfelge')).toBeVisible()
    expect(card.getByText('Profil knapp, Erneuerung empfehlen')).toBeVisible()
    expect(card.getByText(/Vorne links: 3,2 mm/)).toHaveAttribute('data-tread-status', 'URGENT')
    expect(card.getByText(/Vorne rechts: 3,2 mm/)).toHaveAttribute('data-tread-status', 'RECOMMENDED')
    expect(card.getByText(/Hinten links: 6 mm/)).toHaveAttribute('data-tread-status', 'GOOD')
    expect(card.getAllByText('Dringend')).toHaveLength(2)
    expect(card.getAllByText('Knapp')).toHaveLength(1)
  })

  it('lists duplicate and blank scanner DOT slots once without key warnings (AUT-2091)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    Object.assign(state.tyreSet, { dotCodes: ['2423', '2423', '', '2423'], treadDepthMm: { FL: 5 }, recordedEvaluation: { FL: evaluation('GOOD', [], { ageMonths: 30, productionWeek: 24, productionYear: 2023 }) } })
    renderPage()
    const card = within(await screen.findByTestId('tyre-set-recorded-data'))
    expect(card.getAllByText('2423 · 30 Monate')).toHaveLength(1)
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('falls back to the minimum age for legacy DOTs without exact age (AUT-2091)', async () => {
    Object.assign(state.tyreSet, { dotCodes: ['242'], treadDepthMm: { FL: 5 }, recordedEvaluation: { FL: evaluation('GOOD', [], { ageMonths: null, minimumAgeMonths: 300, productionWeek: 24, productionYear: null }) } })
    renderPage()
    const card = within(await screen.findByTestId('tyre-set-recorded-data'))
    expect(card.getByText('242 · Mindestens 300 Monate')).toBeVisible()
  })

  it('shows no badge when the backend could not evaluate the tread (AUT-2091)', async () => {
    Object.assign(state.tyreSet, { treadDepthMm: { FL: 3.2 } })
    renderPage()
    const card = within(await screen.findByTestId('tyre-set-recorded-data'))
    expect(card.getByText(/Vorne links: 3,2 mm/)).toHaveAttribute('data-tread-status', 'NONE')
    expect(card.queryByText('Knapp')).not.toBeInTheDocument()
    expect(card.queryByText('Dringend')).not.toBeInTheDocument()
  })

  it('shows dashes on the rows without data (AUT-2091)', async () => {
    renderPage()
    const card = await screen.findByTestId('tyre-set-recorded-data')
    for (const label of ['Marke / Modell', 'DOT', 'Profiltiefe', 'Zustand']) {
      expect(within(card).getByText(label).nextElementSibling).toHaveTextContent('—')
    }
  })

  it('does not duplicate set data next to a measurement (AUT-2091)', async () => {
    state.tyreSet.latestMeasurement = measurement
    renderPage()
    await screen.findByRole('heading', { name: 'Reifengutachten' })
    expect(screen.queryByTestId('tyre-set-recorded-data')).not.toBeInTheDocument()
  })

  it('keeps storage details and event notes visible alongside the report', async () => {
    state.tyreSet.binLabel = 'B-4'
    state.tyreSet.locationCode = 'RACK-A'
    state.tyreSet.dimension = '205/55 R16'
    state.tyreSet.events = [{ id: 'event-1', eventType: 'CHECK_IN', occurredAt: '2026-10-01T10:00:00Z', note: 'Rack checked' }]
    renderPage()
    expect(await screen.findByText(deInventory.tyreStorage.detail.storageTitle)).toBeVisible()
    const storage = storageCard()
    expect(storage.getByText(/: B-4$/)).toBeVisible()
    expect(storage.getByText(/RACK-A/)).toBeVisible()
    expect(storage.queryByText(/Dimension/)).not.toBeInTheDocument()
    expect(screen.queryByText(/&#x2F;/)).not.toBeInTheDocument()
    expect(screen.getByText('Rack checked')).toBeVisible()
  })

  it('names places, person and km in one line per event (AUT-4176)', async () => {
    const base = { occurredAt: '2026-10-01T10:00:00Z', note: null }
    state.tyreSet.events = [
      { ...base, id: 'e-move', eventType: 'MOVED', fromPlace: 'RL-A · V-1', toPlace: 'RL-B · V-2', actorName: 'Lukas', odometer: 45300 },
      { ...base, id: 'e-in', eventType: 'CHECK_IN', toPlace: 'RL-A · V-1', actorName: 'Sara', odometer: null },
      { ...base, id: 'e-out', eventType: 'CHECK_OUT', fromPlace: 'RL-B · V-2', actorName: null, odometer: 46000 },
      { ...base, id: 'e-check', eventType: 'INSPECTED', toPlace: 'RL-A', actorName: 'Eva' },
    ]
    renderPage()
    const lines = await screen.findAllByTestId('tyre-set-event-line')
    expect(lines.map((line) => line.textContent)).toEqual([
      'von RL-A · V-1 nach RL-B · V-2, Lukas, 45.300 km',
      'nach RL-A · V-1, Sara',
      'von RL-B · V-2, 46.000 km',
      'Platz RL-A, Eva',
    ])
  })

  it('shows no event line when neither place, person nor km was recorded (AUT-4176)', async () => {
    state.tyreSet.events = [{ id: 'e-1', eventType: 'OWNER_CHANGED', occurredAt: '2026-10-01T10:00:00Z', note: 'alt' }]
    renderPage()
    expect(await screen.findByText('alt')).toBeVisible()
    expect(screen.queryByTestId('tyre-set-event-line')).not.toBeInTheDocument()
  })

  it('renders tyre dimension and other fields containing slashes without HTML entity escaping (AUT-829)', async () => {
    state.tyreSet.dimension = '205/55 R16 91H'
    state.tyreSet.binLabel = 'RACK/B-1'
    renderPage()
    expect((await screen.findAllByText('205/55 R16 91H'))[0]).toBeVisible()
    expect(storageCard().queryByText(/91H/)).not.toBeInTheDocument()
    expect(storageCard().getByText('Lagerplatz: RACK/B-1')).toBeVisible()
    expect(screen.queryByText(/&#x2F;/)).not.toBeInTheDocument()
  })

  function withStoredFixture() {
    state.tyreSet.binLabel = 'B-4'
    state.tyreSet.locationCode = 'RACK-A'
    state.tyreSet.storedSince = '2026-01-10T10:00:00Z'
    state.tyreSet.dimension = '205/55 R16'
  }

  /** The print tag repeats storage rows for paper; on-screen assertions stay inside the storage card. */
  function storageCard() {
    const card = screen
      .getByText(deInventory.tyreStorage.detail.storageTitle)
      .closest('.no-print')
    if (!(card instanceof HTMLElement)) throw new Error('storage card not rendered')
    return within(card)
  }

  it('shows bin, location and stored-since for an IN_STORAGE set (AUT-1115)', async () => {
    withStoredFixture()
    renderPage()
    expect(await screen.findByText('Lagerort: RACK-A')).toBeVisible()
    expect(storageCard().getByText('Lagerplatz: B-4')).toBeVisible()
    expect(screen.getByText('Eingelagert seit: 10.01.2026')).toBeVisible()
  })

  it.each([
    ['ON_VEHICLE', 'CHECK_OUT'],
    ['RETURNED', 'CHECK_OUT'],
  ] as const)('replaces the stale storage rows with the checkout date for %s (AUT-1115)', async (status, eventType) => {
    withStoredFixture()
    state.tyreSet.status = status
    state.tyreSet.events = [
      { id: 'event-1', eventType: 'CHECK_IN', occurredAt: '2026-01-10T10:00:00Z' },
      { id: 'event-2', eventType, occurredAt: '2026-04-15T10:00:00Z' },
      { id: 'event-3', eventType, occurredAt: '2025-05-02T10:00:00Z' },
    ]
    renderPage()
    expect(await screen.findByText('Ausgelagert am: 15.04.2026')).toBeVisible()
    expect(screen.queryByText(/Eingelagert seit/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Lagerplatz/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Lagerort/)).not.toBeInTheDocument()
    // One on-screen row plus the dimension on each of the printed wheel labels (AUT-2109).
    expect(screen.getAllByText('205/55 R16')).toHaveLength(1 + state.tyreSet.tyreCount)
    expect(storageCard().queryByText(/Dimension/)).not.toBeInTheDocument()
  })

  it('shows the disposal date instead of storage rows for a DISPOSED set (AUT-1115)', async () => {
    withStoredFixture()
    state.tyreSet.status = 'DISPOSED'
    state.tyreSet.events = [{ id: 'event-1', eventType: 'DISPOSED', occurredAt: '2026-06-01T10:00:00Z' }]
    renderPage()
    expect(await screen.findByText('Entsorgt am: 01.06.2026')).toBeVisible()
    expect(screen.queryByText(/Eingelagert seit/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Lagerplatz/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Lagerort/)).not.toBeInTheDocument()
  })

  it.each([
    ['CHECK_OUT', 'ON_VEHICLE', '2026-01-31T23:30:00Z', 'Ausgelagert am: 01.02.2026'],
    ['CHECK_OUT', 'ON_VEHICLE', '2026-06-30T22:30:00Z', 'Ausgelagert am: 01.07.2026'],
    ['DISPOSED', 'DISPOSED', '2026-06-30T22:30:00Z', 'Entsorgt am: 01.07.2026'],
  ] as const)('shows the local day of a %s event at 00:30 (%s, %s) (AUT-4469)', async (eventType, status, occurredAt, text) => {
    withStoredFixture()
    state.tyreSet.status = status
    state.tyreSet.events = [{ id: 'event-1', eventType, occurredAt }]
    renderPage()
    expect(await screen.findByText(text)).toBeVisible()
  })

  it('shows no storage rows and no dates for a NEW set (AUT-1115)', async () => {
    withStoredFixture()
    state.tyreSet.status = 'NEW'
    renderPage()
    expect((await screen.findAllByText('205/55 R16'))[0]).toBeVisible()
    expect(screen.queryByText(/Eingelagert seit/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Lagerplatz/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Lagerort/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Ausgelagert am/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Entsorgt am/)).not.toBeInTheDocument()
  })

  it.each(['OWNER', 'ADMIN', 'SALES', 'TECH'] as const)('offers the registered inspection action to %s and opens the dialog via URL', async (role) => {
    state.role = role
    renderPage('?tab=history')
    const button = await screen.findByRole('button', { name: 'Reifenmessung erfassen' })
    expect(button).toHaveAttribute('data-action-id', 'tyreSet.recordTyreMeasurement')
    fireEvent.click(button)
    expect(await screen.findByRole('dialog')).toBeVisible()
    expect(screen.getByRole('checkbox', { name: 'Reifenmessung erfassen' })).toBeVisible()
    expect(screen.getByLabelText('Current URL')).toHaveTextContent('action=recordTyreMeasurement')
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByLabelText('Current URL')).toHaveTextContent('?tab=history')
  })

  it('opens inspection from the palette URL and clears only its action on close', async () => {
    renderPage('?action=recordTyreMeasurement&tab=history')
    expect(await screen.findByRole('dialog')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByLabelText('Current URL')).toHaveTextContent('?tab=history')
  })

  it('offers TECH Auslagern and Umlagern but neither edit nor Entsorgen (AUT-4182)', async () => {
    state.role = 'TECH'
    renderPage()
    expect(await screen.findByRole('button', { name: deInventory.actions.checkOut })).toBeVisible()
    expect(screen.getByRole('button', { name: deInventory.actions.move })).toBeVisible()
    for (const label of [deInventory.actions.edit, deInventory.actions.dispose]) {
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument()
    }
  })

  it.each([null] as const)('hides ordinary hotel write actions for %s', async (role) => {
    state.role = role
    renderPage()
    await screen.findByRole('heading', { name: 'Winter' })
    for (const label of [deInventory.actions.edit, deInventory.actions.checkOut, deInventory.actions.move, MORE]) {
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument()
    }
  })

  it('does not mount the location-fetching edit form for TECH', async () => {
    state.role = 'TECH'
    renderPage()
    await screen.findByRole('heading', { name: 'Winter' })
    expect(useLocations).not.toHaveBeenCalled()
  })

  it('opens the plain Einlagern dialog for TECH, without a workshop order field (AUT-4182)', async () => {
    state.role = 'TECH'
    state.tyreSet.status = 'ON_VEHICLE'
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: deInventory.actions.checkIn }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(deInventory.tyreStorage.actionDialog.bin)).toBeVisible()
    expect(within(dialog).queryByText(deInventory.tyreStorage.actionDialog.workshopOrderId)).not.toBeInTheDocument()
    expect(useLocations).toHaveBeenCalledWith({ enabled: true, tyreRacks: true })
  })

  it('allows inspection of a disposed set with a vehicle but no storage movements', async () => {
    state.tyreSet.status = 'DISPOSED'
    renderPage('?action=recordTyreMeasurement&tab=history')
    expect(await screen.findByRole('dialog')).toBeVisible()
    for (const label of [deInventory.actions.checkIn, deInventory.actions.checkOut, deInventory.actions.move, MORE]) {
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument()
    }
  })

  it('keeps check-out and disposal available without a rack but hides move', async () => {
    state.tyreSet.locationId = null
    renderPage()
    expect(await screen.findByRole('button', { name: deInventory.actions.checkOut })).toBeVisible()
    expect(screen.queryByRole('button', { name: deInventory.actions.move })).not.toBeInTheDocument()
    expect(await openMoreMenu()).toBeVisible()
  })

  it.each([
    ['IN_STORAGE', deInventory.actions.checkOut, deInventory.tyreStorage.actionDialog.checkOut],
    ['IN_STORAGE', deInventory.actions.move, deInventory.tyreStorage.actionDialog.move],
    ['ON_VEHICLE', deInventory.actions.checkIn, deInventory.tyreStorage.actionDialog.checkIn],
    ['NEW', deInventory.actions.checkIn, deInventory.tyreStorage.actionDialog.checkIn],
  ] as const)('opens the matching dialog for %s action %s', async (status, label, title) => {
    state.tyreSet.status = status
    renderPage('?tab=history')
    fireEvent.click(await screen.findByRole('button', { name: label }))
    expect(await screen.findByRole('dialog', { name: title })).toBeVisible()
    expect(screen.getByLabelText('Current URL')).toHaveTextContent('?tab=history')
  })

  it('keeps disposal behind "Mehr" and opens a dialog that names set and customer (AUT-4168)', async () => {
    state.tyreSet.customerName = 'Markus Gruber'
    renderPage('?tab=history')
    await screen.findByRole('heading', { name: 'Winter' })
    expect(screen.queryByRole('button', { name: deInventory.actions.dispose })).not.toBeInTheDocument()
    fireEvent.click(await openMoreMenu())
    const dialog = await screen.findByRole('dialog', { name: deInventory.tyreStorage.disposal.title })
    expect(dialog).toHaveTextContent('Winter · TS-000042 · Markus Gruber')
    expect(screen.getByLabelText('Current URL')).toHaveTextContent('?tab=history')
  })

  it.each(['OWNER', 'ADMIN', 'SALES'] as const)('keeps existing write actions for %s', async (role) => {
    state.role = role
    renderPage()
    expect(await screen.findByRole('button', { name: deInventory.actions.edit })).toBeVisible()
    expect(screen.getByRole('button', { name: deInventory.actions.checkOut })).toBeVisible()
    expect(screen.getByRole('button', { name: deInventory.actions.move })).toBeVisible()
    expect(screen.getByRole('button', { name: MORE })).toBeVisible()
  })

  it.each([null])('blocks palette inspection for unauthorized role %s', async (role) => {
    state.role = role
    renderPage('?action=recordTyreMeasurement')
    await screen.findByRole('heading', { name: 'Winter' })
    expect(screen.queryByRole('button', { name: 'Reifenmessung erfassen' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('hides record entry and blocks palette opening without a vehicle', async () => {
    state.tyreSet.vehicleId = null
    renderPage('?action=recordTyreMeasurement')
    await screen.findByRole('heading', { name: 'Winter' })
    expect(screen.queryByRole('button', { name: 'Reifenmessung erfassen' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders header buttons from the registry with data-action-id and publishes them to Cmd+K (AUT-706)', async () => {
    function PaletteProbe() {
      const items = useCurrentRecordActions({ entity: 'tyre_set', id: 'set-1' })
      return (
        <div data-testid="tyre-palette-probe">
          {items.map((item) => (
            <button key={item.id} type="button" data-palette-id={item.id} onClick={item.onSelect}>
              {item.label}
            </button>
          ))}
        </div>
      )
    }
    const { container } = render(
      <MemoryRouter initialEntries={['/workshop/tyre-storage/set-1']}>
        <Routes>
          <Route path="/workshop/tyre-storage/:id" element={<><TyreSetDetailPage /><PaletteProbe /></>} />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByRole('heading', { name: 'Winter' })
    for (const id of ['tyreSet.edit', 'tyreSet.printTag', 'tyreSet.checkOut', 'tyreSet.move']) {
      expect(container.querySelector(`[data-action-id="${id}"]`)).toBeInTheDocument()
    }
    await waitFor(() => {
      const paletteIds = Array.from(
        screen.getByTestId('tyre-palette-probe').querySelectorAll('button'),
      ).map((b) => b.getAttribute('data-palette-id'))
      expect(paletteIds).toEqual(['tyreSet.edit', 'tyreSet.printTag', 'tyreSet.checkOut', 'tyreSet.move', 'tyreSet.dispose'])
    })

    fireEvent.click(screen.getByTestId('tyre-palette-probe').querySelector('[data-palette-id="tyreSet.dispose"]')!)
    expect(await screen.findByRole('dialog', { name: deInventory.tyreStorage.disposal.title })).toBeVisible()
  })

  it('omits hotel write actions from Cmd+K for TECH (AUT-706)', async () => {
    state.role = 'TECH'
    function PaletteProbe() {
      const items = useCurrentRecordActions({ entity: 'tyre_set', id: 'set-1' })
      return <output data-testid="tyre-palette-ids">{items.map((i) => i.id).join(',')}</output>
    }
    render(
      <MemoryRouter initialEntries={['/workshop/tyre-storage/set-1']}>
        <Routes>
          <Route path="/workshop/tyre-storage/:id" element={<><TyreSetDetailPage /><PaletteProbe /></>} />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByRole('heading', { name: 'Winter' })
    await waitFor(() => {
      expect(screen.getByTestId('tyre-palette-ids')).toHaveTextContent('tyreSet.printTag')
    })
    expect(screen.getByTestId('tyre-palette-ids')).not.toHaveTextContent('tyreSet.dispose')
  })

  function printTag() {
    const tag = document.querySelector('.tyre-set-print-label')
    if (!(tag instanceof HTMLElement)) throw new Error('print tag not rendered')
    return within(tag)
  }

  it('prints the German label with season, rack, bin, DOTs, tread, stored-since and site (AUT-1121)', async () => {
    withStoredFixture()
    state.tyreSet.label = 'Winterräder W-1130QA'
    state.tyreSet.customerName = 'Max Muster'
    state.tyreSet.vehiclePlate = 'W-1130QA'
    state.tyreSet.latestMeasurement = measurement
    renderPage()
    await screen.findByRole('heading', { name: 'Winterräder W-1130QA' })

    const tag = printTag()
    expect(tag.getByText('Filiale Wien')).toBeInTheDocument()
    expect(tag.getByText('Winter')).toBeInTheDocument()
    expect(tag.getByText('Regal: RACK-A')).toBeInTheDocument()
    expect(tag.getByText('Lagerplatz: B-4')).toBeInTheDocument()
    expect(tag.getByText('DOT: 1220')).toBeInTheDocument()
    expect(tag.getByText('Profil: 3,5 mm · Grenzwertig')).toBeInTheDocument()
    expect(tag.getByText('Eingelagert am: 10.01.2026')).toBeInTheDocument()
  })

  it.each([
    ['WINTER', 'Winter'],
    ['SUMMER', 'Summer'],
    ['ALL_SEASON', 'All-season'],
  ] as const)('prints the English season label %s as %s, never the enum (AUT-1121)', async (season, label) => {
    await changeUiLanguage('en')
    state.tyreSet.label = 'Winterräder W-1130QA'
    state.tyreSet.season = season
    renderPage()
    await screen.findByRole('heading', { name: 'Winterräder W-1130QA' })

    const tag = printTag()
    expect(tag.getByText(label)).toBeInTheDocument()
    expect(tag.queryByText(season)).not.toBeInTheDocument()
  })

  it('omits the DOT and tread rows on the print tag without a measurement (AUT-1121)', async () => {
    withStoredFixture()
    renderPage()
    await screen.findByRole('heading', { name: 'Winter' })

    const tag = printTag()
    expect(tag.queryByText(/^DOT:/)).not.toBeInTheDocument()
    expect(tag.queryByText(/^Profil:/)).not.toBeInTheDocument()
  })
})

describe('TyreSetDetailPage label QR (AUT-1136)', () => {
  it('prints the QR and the 8-character code only with the flag on', () => {
    state.qrEnabled = true
    const { unmount } = renderPage()
    expect(document.querySelector('.tyre-set-print-tag svg[data-qr-value]')).not.toBeNull()
    expect(screen.getAllByTestId('tyre-label-code')[0]).toHaveTextContent('SET1')
    unmount()

    state.qrEnabled = false
    renderPage()
    expect(document.querySelector('.tyre-set-print-tag svg')).toBeNull()
    expect(screen.queryByTestId('tyre-label-code')).not.toBeInTheDocument()
  })
})
