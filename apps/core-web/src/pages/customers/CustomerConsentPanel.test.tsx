import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as consentApi from '@/api/customer-consent'
import * as authSessionApi from '@/api/auth-session'
import * as sitesApi from '@/api/sites'
import { CustomerConsentPanel } from './CustomerConsentPanel'

vi.mock('@/api/customer-consent')
vi.mock('@/api/auth-session')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(null) }))
vi.mock('@/api/sites')

const LE_1 = { id: 'site-1', code: 'S1', name: 'Site 1', legalEntityId: 'le-1', legalEntityName: 'Autohaus Nord GmbH' }
const LE_2 = { id: 'site-2', code: 'S2', name: 'Site 2', legalEntityId: 'le-2', legalEntityName: 'Autohaus Süd GmbH' }

function mockSiteContext(sites: Array<typeof LE_1>, activeSiteId = 'site-1') {
  vi.mocked(authSessionApi.useAuthSession).mockReturnValue({
    data: { activeSiteId, activeTenant: { id: 't-1', name: 'T1', slug: 't1' } },
    isLoading: false,
  } as unknown as ReturnType<typeof authSessionApi.useAuthSession>)
  vi.mocked(sitesApi.useMySites).mockReturnValue({
    data: sites,
    isLoading: false,
  } as unknown as ReturnType<typeof sitesApi.useMySites>)
}

function mockQueries(
  preferences: { data?: unknown; isLoading: boolean; isError?: boolean; refetch?: () => void },
  history: { data?: unknown; isLoading: boolean; isError?: boolean; refetch?: () => void },
) {
  vi.mocked(consentApi.useCustomerCommunicationPreferences).mockReturnValue(
    preferences as unknown as ReturnType<typeof consentApi.useCustomerCommunicationPreferences>,
  )
  vi.mocked(consentApi.useCustomerCommunicationHistory).mockReturnValue(
    history as unknown as ReturnType<typeof consentApi.useCustomerCommunicationHistory>,
  )
}

describe('CustomerConsentPanel loading states (AUT-659)', () => {
  beforeEach(() => {
    mockSiteContext([LE_1])
    vi.mocked(consentApi.useRecordCommunicationEvent).mockReturnValue(
      { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof consentApi.useRecordCommunicationEvent>,
    )
  })
  afterEach(cleanup)

  // Regression: the loading state was a bare "…" with no skeleton and no status for screen readers.
  it('WHEN the consent preferences are loading THEN a labelled Skeleton is shown instead of the dots', async () => {
    mockQueries({ data: undefined, isLoading: true }, { data: undefined, isLoading: true })
    const { container } = render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' /></MemoryRouter>)

    expect(await screen.findByRole('status')).toHaveTextContent('Laden')
    expect(container.querySelector('.animate-pulse')).not.toBeNull()
    expect(screen.queryByText('…')).toBeNull()
  })

  // Regression: the history card showed a bare "…" while the history loaded.
  it('WHEN the communication history is loading THEN a labelled Skeleton is shown in the history card', async () => {
    mockQueries(
      { data: { preferences: [], controller_legal_entity_id: 'le-1', controller_legal_entity_name: null }, isLoading: false },
      { data: undefined, isLoading: true },
    )
    const { container } = render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' /></MemoryRouter>)

    expect(await screen.findByRole('status')).toHaveTextContent('Laden')
    expect(container.querySelectorAll('.animate-pulse')).toHaveLength(1)
    expect(screen.queryByText('…')).toBeNull()
  })
})

describe('CustomerConsentPanel multi-LE controller selection (AUT-1103)', () => {
  beforeEach(() => {
    vi.mocked(consentApi.useRecordCommunicationEvent).mockReturnValue(
      { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof consentApi.useRecordCommunicationEvent>,
    )
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('sends active site LE on 2-LE tenant when customer has no prior communication state and hides selector', async () => {
    mockSiteContext([LE_1, LE_2], 'site-1')
    mockQueries(
      { data: { preferences: [], controller_legal_entity_id: 'le-1', controller_legal_entity_name: LE_1.legalEntityName, revision: 0 }, isLoading: false },
      { data: [], isLoading: false },
    )

    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' existingControllerLegalEntityIds={[]} /></MemoryRouter>)

    expect(await screen.findByText(/Autohaus Nord GmbH/)).toBeInTheDocument()
    expect(consentApi.useCustomerCommunicationPreferences).toHaveBeenCalledWith('cust-1', 'le-1', true)
    expect(consentApi.useCustomerCommunicationHistory).toHaveBeenCalledWith('cust-1', 'le-1', true)
    expect(screen.queryByRole('combobox', { name: 'Rechtsträger' })).toBeNull()
  })

  it('uses single existing state LE when it differs from active site LE', async () => {
    mockSiteContext([LE_1, LE_2], 'site-1')
    mockQueries(
      { data: { preferences: [], controller_legal_entity_id: 'le-2', controller_legal_entity_name: LE_2.legalEntityName, revision: 1 }, isLoading: false },
      { data: [], isLoading: false },
    )

    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' existingControllerLegalEntityIds={['le-2']} /></MemoryRouter>)

    expect(await screen.findByRole('combobox', { name: 'Rechtsträger' })).toBeInTheDocument()
    expect(consentApi.useCustomerCommunicationPreferences).toHaveBeenCalledWith('cust-1', 'le-2', true)
    expect(consentApi.useCustomerCommunicationHistory).toHaveBeenCalledWith('cust-1', 'le-2', true)
  })

  it('shows error alert with retry button when preferences fail to load', async () => {
    const refetch = vi.fn()
    mockSiteContext([LE_1])
    mockQueries(
      { data: undefined, isLoading: false, isError: true, refetch },
      { data: [], isLoading: false },
    )

    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' /></MemoryRouter>)

    const retryBtn = await screen.findByRole('button', { name: 'Erneut versuchen' })
    fireEvent.click(retryBtn)
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  // Regression: a disabled useMySites query reports isLoading=false while the session tenant id is
  // still missing, so gating on !sitesLoading let a cold consent open GET without controller_legal_entity_id.
  it('gates consent queries until site data resolves so a cold open never GETs without a controller LE', async () => {
    vi.mocked(authSessionApi.useAuthSession).mockReturnValue({
      data: { activeSiteId: 'site-1', activeTenant: { id: 't-1', name: 'T1', slug: 't1' } },
      isLoading: false,
    } as unknown as ReturnType<typeof authSessionApi.useAuthSession>)
    vi.mocked(sitesApi.useMySites).mockReturnValue({
      data: undefined,
      isLoading: false,
    } as unknown as ReturnType<typeof sitesApi.useMySites>)
    mockQueries({ data: undefined, isLoading: false }, { data: undefined, isLoading: false })

    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' existingControllerLegalEntityIds={[]} /></MemoryRouter>)

    expect(consentApi.useCustomerCommunicationPreferences).toHaveBeenCalledWith('cust-1', undefined, false)
    expect(consentApi.useCustomerCommunicationHistory).toHaveBeenCalledWith('cust-1', undefined, false)
    expect(await screen.findByRole('status')).toHaveTextContent('Laden')
  })

  // Regression guard (AUT-1111): explanatory paragraph under Kontaktpräferenzen violates Kompakte Texte.
  it('WHEN the tenant has a single legal entity THEN neither Rechtsträger nor Version is shown', async () => {
    mockSiteContext([LE_1])
    mockQueries(
      { data: { preferences: [], controller_legal_entity_id: 'le-1', controller_legal_entity_name: 'Default Workshop', revision: 0 }, isLoading: false },
      { data: [], isLoading: false },
    )

    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' /></MemoryRouter>)

    expect(await screen.findByText('Kontaktpräferenzen')).toBeInTheDocument()
    expect(screen.queryByText(/Rechtsträger/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Default Workshop/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Version/)).not.toBeInTheDocument()
  })

  it('WHEN preferences exist THEN labels appear once, Nein is never repeated and a reason replaces a bare Nein', async () => {
    mockSiteContext([LE_1])
    const preferences = ['PICKERL_REMINDER', 'NEWSLETTER'].flatMap((purpose) =>
      ['EMAIL', 'SMS', 'PHONE'].map((channel) => ({
        channel,
        purpose,
        effective_status: null,
        allowed: purpose === 'NEWSLETTER' && channel === 'EMAIL',
        reason: purpose === 'NEWSLETTER' && channel === 'EMAIL' ? 'ALLOWED' : 'MARKETING_PERMISSION_MISSING',
      })),
    )
    mockQueries(
      { data: { preferences, controller_legal_entity_id: 'le-1', controller_legal_entity_name: LE_1.legalEntityName, revision: 3 }, isLoading: false },
      { data: [], isLoading: false },
    )

    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' /></MemoryRouter>)

    const matrix = await screen.findByTestId('consent-preferences-matrix')
    expect(within(matrix).getAllByText('E-Mail')).toHaveLength(1)
    expect(within(matrix).getAllByText('Newsletter')).toHaveLength(1)
    expect(within(matrix).queryAllByText('Nein')).toHaveLength(0)
    expect(within(matrix).getAllByText('Keine Einwilligung').length).toBeGreaterThan(0)
    expect(within(matrix).getByRole('img', { name: 'Ja' })).toBeInTheDocument()
  })

  it('omits the explanatory description paragraph while keeping the panel title', async () => {
    mockSiteContext([LE_1])
    mockQueries(
      { data: { preferences: [], controller_legal_entity_id: 'le-1', controller_legal_entity_name: LE_1.legalEntityName, revision: 1 }, isLoading: false },
      { data: [], isLoading: false },
    )

    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' /></MemoryRouter>)

    expect(await screen.findByText('Kontaktpräferenzen')).toBeInTheDocument()
    expect(
      screen.queryByText('Marketing- und Auftragskontakt für diesen Kunden (je Rechtsträger).'),
    ).not.toBeInTheDocument()
  })
})
