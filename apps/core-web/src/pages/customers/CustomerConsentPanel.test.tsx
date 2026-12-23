import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as consentApi from '@/api/customer-consent'
import * as authSessionApi from '@/api/auth-session'
import * as sitesApi from '@/api/sites'
import * as privacyApi from '@/api/customer-privacy-declarations'
import { toast } from 'sonner'
import { CustomerConsentPanel } from './CustomerConsentPanel'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

vi.mock('@/api/customer-consent')
vi.mock('@/api/auth-session')
const access = vi.hoisted(() => ({ role: null as 'OWNER' | null }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(access.role) }))
vi.mock('@/api/sites')
vi.mock('@/api/customer-privacy-declarations')
vi.mock('@/api/customer-advertising-block', () => ({ useAdvertisingBlock: () => ({ data: undefined }) }))
vi.mock('./advertising-block/use-block-reminder', () => ({ useBlockReminder: () => vi.fn() }))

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

beforeEach(() => {
  vi.mocked(privacyApi.usePrivacyDeclarations).mockReturnValue(
    { data: [], isLoading: false } as unknown as ReturnType<typeof privacyApi.usePrivacyDeclarations>,
  )
  vi.mocked(privacyApi.usePrivacySignatureOptionsByController).mockReturnValue(new Map())
  vi.mocked(privacyApi.usePrivacyCommand).mockReturnValue(
    { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof privacyApi.usePrivacyCommand>,
  )
})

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

  it('WHEN preferences exist THEN labels appear once, cells are icons and the reason is stated once', async () => {
    mockSiteContext([LE_1])
    const preferences = ['PICKERL_REMINDER', 'NEWSLETTER'].flatMap((purpose) =>
      ['EMAIL', 'SMS', 'PHONE'].map((channel) => {
        const granted = purpose === 'NEWSLETTER' && channel === 'EMAIL'
        return {
          channel,
          purpose,
          effective_status: granted ? 'GRANTED' : null,
          allowed: granted,
          reason: granted ? 'ALLOWED' : 'MARKETING_PERMISSION_MISSING',
        }
      }),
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
    expect(within(matrix).queryByText('Erteilt')).not.toBeInTheDocument()
    expect(within(matrix).getAllByRole('img', { name: 'Ja' })).toHaveLength(1)
    expect(within(matrix).getAllByRole('img', { name: 'Keine Einwilligung' })).toHaveLength(5)
    expect(within(matrix).queryAllByText('Keine Einwilligung')).toHaveLength(0)
    expect(screen.getAllByText(/Keine Einwilligung/)).toHaveLength(1)
  })

  it('WHEN blocked cells have different reasons THEN the differing reason is visible in its own cell and the common one once', async () => {
    mockSiteContext([LE_1])
    const preferences = ['EMAIL', 'SMS', 'PHONE'].map((channel) => ({
      channel,
      purpose: 'NEWSLETTER',
      effective_status: channel === 'EMAIL' ? 'REVOKED' : null,
      allowed: false,
      reason: channel === 'EMAIL' ? 'CONTACT_WITHDRAWN' : 'MARKETING_PERMISSION_MISSING',
    }))
    mockQueries(
      { data: { preferences, controller_legal_entity_id: 'le-1', controller_legal_entity_name: null, revision: 1 }, isLoading: false },
      { data: [], isLoading: false },
    )

    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' /></MemoryRouter>)

    const matrix = await screen.findByTestId('consent-preferences-matrix')
    expect(within(matrix).getByText('Widerrufen')).toBeInTheDocument()
    expect(within(matrix).getAllByRole('img', { name: 'Keine Einwilligung' })).toHaveLength(2)
    expect(screen.getAllByText(/Keine Einwilligung/)).toHaveLength(1)
  })

  // Regression guard (AUT-1111): explanatory paragraph under Kontaktpräferenzen violates Kompakte Texte.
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

describe('CustomerConsentPanel grant and revoke (AUT-2447 regression)', () => {
  const mutateAsync = vi.fn().mockResolvedValue({})
  const blocked = {
    controller_legal_entity_id: 'le-1',
    controller_legal_entity_name: null,
    revision: 4,
    preferences: [{ channel: 'EMAIL', purpose: 'NEWSLETTER', effective_status: null, allowed: false, reason: 'MARKETING_PERMISSION_MISSING' }],
  }
  const granted = {
    ...blocked,
    revision: 5,
    preferences: [{ channel: 'EMAIL', purpose: 'NEWSLETTER', effective_status: 'GRANTED', allowed: true, reason: 'ALLOWED' }],
  }

  beforeEach(() => {
    access.role = 'OWNER'
    mockSiteContext([LE_1])
    vi.mocked(consentApi.useRecordCommunicationEvent).mockReturnValue(
      { mutateAsync, isPending: false } as unknown as ReturnType<typeof consentApi.useRecordCommunicationEvent>,
    )
  })
  afterEach(() => {
    access.role = null
    mutateAsync.mockReset().mockResolvedValue({})
    vi.mocked(toast.success).mockClear()
    vi.mocked(toast.error).mockClear()
    cleanup()
  })

  it.each([
    { name: 'grant', open: 'Marketing-Einwilligung erfassen', confirm: 'Bestätigen und speichern', status: 'GRANTED', extra: { text_version: 'mkt-v1' }, prefs: blocked, revision: 4 },
    { name: 'revoke', open: 'Marketing widerrufen', confirm: 'Widerruf bestätigen', status: 'REVOKED', extra: {}, prefs: granted, revision: 5 },
  ])('WHEN a user records a $name THEN the event is sent for channel, purpose and controller', async ({ open, confirm, status, extra, prefs, revision }) => {
    mockQueries({ data: prefs, isLoading: false }, { data: [], isLoading: false })
    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' contactEmail='a@example.com' /></MemoryRouter>)

    fireEvent.click(await screen.findByRole('button', { name: open }))
    if (status === 'GRANTED') {
      fireEvent.change(await screen.findByLabelText('Dem Kunden gezeigter Einwilligungstext'), { target: { value: 'Ich stimme zu' } })
    }
    fireEvent.click(await screen.findByRole('button', { name: confirm }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        controller_legal_entity_id: 'le-1',
        expected_revision: revision,
        channel: 'EMAIL',
        purpose: 'NEWSLETTER',
        status,
        ...extra,
      }),
    )
  })

  it('WHEN the grant dialog opens THEN purposes show labels, no raw enum and no text version control', async () => {
    mockQueries({ data: blocked, isLoading: false }, { data: [], isLoading: false })
    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' contactEmail='a@example.com' /></MemoryRouter>)

    fireEvent.click(await screen.findByRole('button', { name: 'Marketing-Einwilligung erfassen' }))
    const select = await screen.findByLabelText('Zweck')
    const labels = within(select).getAllByRole('option').map((o) => o.textContent)
    expect(labels).toHaveLength(5)
    for (const raw of ['PICKERL_REMINDER', 'SERVICE_REMINDER', 'REVIEW_REQUEST', 'SEASONAL_OFFERS', 'NEWSLETTER']) {
      expect(labels).not.toContain(raw)
    }
    expect(labels).toContain('Pickerl-Erinnerung')
    expect(screen.queryByText(/Textversion|mkt-v1/)).toBeNull()
    expect(screen.queryByDisplayValue('mkt-v1')).toBeNull()
  })

  it('WHEN the refreshed preferences arrive THEN the matrix shows the updated state', async () => {
    mockQueries({ data: blocked, isLoading: false }, { data: [], isLoading: false })
    const view = render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' /></MemoryRouter>)
    const matrix = await screen.findByTestId('consent-preferences-matrix')
    expect(within(matrix).queryByRole('img', { name: 'Ja' })).not.toBeInTheDocument()

    mockQueries({ data: granted, isLoading: false }, { data: [], isLoading: false })
    view.rerender(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' /></MemoryRouter>)

    expect(within(await screen.findByTestId('consent-preferences-matrix')).getByRole('img', { name: 'Ja' })).toBeInTheDocument()
  })

  describe('revoke all granted consents (AUT-2815)', () => {
    const row = (purpose: string, channel: string, on: boolean) => ({
      channel,
      purpose,
      effective_status: on ? 'GRANTED' : null,
      allowed: on,
      reason: on ? 'ALLOWED' : 'MARKETING_PERMISSION_MISSING',
    })
    const multi = {
      ...blocked,
      revision: 7,
      preferences: [
        row('NEWSLETTER', 'EMAIL', true),
        row('NEWSLETTER', 'SMS', true),
        row('NEWSLETTER', 'PHONE', false),
        row('PICKERL_REMINDER', 'EMAIL', false),
        row('PICKERL_REMINDER', 'PHONE', true),
      ],
    }
    const view = () =>
      render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' contactEmail='a@example.com' /></MemoryRouter>)

    it('WHEN the dialog opens THEN every granted purpose/channel is checked and one confirm revokes all of them', async () => {
      mutateAsync.mockResolvedValueOnce({ revision: 8 }).mockResolvedValueOnce({ revision: 9 }).mockResolvedValueOnce({ revision: 10 })
      mockQueries({ data: multi, isLoading: false }, { data: [], isLoading: false })
      view()

      fireEvent.click(await screen.findByRole('button', { name: 'Marketing widerrufen' }))
      const list = await screen.findByTestId('consent-revoke-list')
      expect(within(list).getAllByRole('checkbox')).toHaveLength(3)
      for (const box of within(list).getAllByRole('checkbox')) expect(box).toBeChecked()
      expect(screen.queryByTestId('disabled-reason')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'Widerruf bestätigen' }))

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(3))
      const sent = mutateAsync.mock.calls.map(([body]) => body)
      expect(sent.map((b) => `${b.purpose}|${b.channel}|${b.status}|${b.expected_revision}`)).toEqual([
        'NEWSLETTER|EMAIL|REVOKED|7',
        'NEWSLETTER|SMS|REVOKED|8',
        'PICKERL_REMINDER|PHONE|REVOKED|9',
      ])
      expect(sent[0].contact_address).toBe('a@example.com')
      expect(sent[1].contact_address).toBeUndefined()
      expect(toast.success).toHaveBeenCalledWith('Widerruf gespeichert')
    })

    it('WHEN an entry is unchecked THEN only the remaining entries are revoked', async () => {
      mutateAsync.mockResolvedValue({})
      mockQueries({ data: multi, isLoading: false }, { data: [], isLoading: false })
      view()

      fireEvent.click(await screen.findByRole('button', { name: 'Marketing widerrufen' }))
      fireEvent.click(within(await screen.findByTestId('consent-revoke-list')).getAllByRole('checkbox')[1])
      fireEvent.click(screen.getByRole('button', { name: 'Widerruf bestätigen' }))

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))
      expect(mutateAsync.mock.calls.map(([b]) => `${b.purpose}|${b.channel}`)).toEqual(['NEWSLETTER|EMAIL', 'PICKERL_REMINDER|PHONE'])
    })

    it('WHEN all entries are unchecked THEN confirm is disabled and says why', async () => {
      mockQueries({ data: multi, isLoading: false }, { data: [], isLoading: false })
      view()

      fireEvent.click(await screen.findByRole('button', { name: 'Marketing widerrufen' }))
      for (const box of within(await screen.findByTestId('consent-revoke-list')).getAllByRole('checkbox')) fireEvent.click(box)

      const confirm = screen.getByRole('button', { name: 'Widerruf bestätigen' })
      expect(confirm).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent('Mindestens eine Einwilligung auswählen')
      expect(confirm).toHaveAttribute('aria-describedby', 'revoke-reason')
    })

    it('WHEN the second of three events fails THEN the first stays sent, the failure message is shown and the dialog stays open', async () => {
      mutateAsync.mockResolvedValueOnce({ revision: 8 }).mockRejectedValueOnce(new Error('boom'))
      mockQueries({ data: multi, isLoading: false }, { data: [], isLoading: false })
      view()

      fireEvent.click(await screen.findByRole('button', { name: 'Marketing widerrufen' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Widerruf bestätigen' }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Einwilligung konnte nicht gespeichert werden'))
      expect(mutateAsync).toHaveBeenCalledTimes(2)
      expect(toast.success).not.toHaveBeenCalled()
      expect(screen.getByTestId('consent-revoke-list')).toBeInTheDocument()
    })
  })

  it('WHEN the customer has no email THEN clicking grant records nothing (AUT-2816)', async () => {
    mockQueries({ data: blocked, isLoading: false }, { data: [], isLoading: false })
    render(<MemoryRouter initialEntries={["/customers/cust-1?tab=consent"]}><CustomerConsentPanel customerId='cust-1' contactEmail={null} /></MemoryRouter>)

    fireEvent.click(await screen.findByRole('button', { name: 'Marketing-Einwilligung erfassen' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mutateAsync).not.toHaveBeenCalled()
  })
})
