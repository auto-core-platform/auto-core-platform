import type { ReactElement } from 'react'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { render, screen, fireEvent, waitFor, cleanup, within, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider, MutationObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { MemoryRouter, useLocation } from 'react-router-dom'
import type {
  WorkshopEstimate,
  WorkshopEstimateVersionDetail,
  WorkshopEstimateVersionSummary,
} from '@/api/workshop-estimates'
import * as estimateApi from '@/api/workshop-estimates'
import type { WorkshopEstimateOverrunWarning } from '@/api/workshop-estimates'
import * as customersApi from '@/api/customers'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { chooseFromMoreMenu, openMoreMenu } from '@/test/more-menu'
import { LineNumberInput } from './LineNumberInput'
import { workshopKeys } from '@/api/workshop'
import { ApprovalLimitContext, type ApprovalLimitCheck } from '@/features/workshop/approval-limit'
import { formatDateTime } from '@/lib/format'
import { estimateCardCustomerOf, type PayerOrder } from '@/features/workshop/payer-references'
import { WorkshopEstimateCard, describeEstimateOverrun } from './WorkshopEstimateCard'

vi.mock('@/api/workshop-estimates', async () => {
  const actual = await vi.importActual<typeof import('@/api/workshop-estimates')>('@/api/workshop-estimates')
  return {
    ...actual,
    useWorkshopOrderEstimate: vi.fn(),
    useWorkshopEstimateVersion: vi.fn(),
    useCreateWorkshopEstimate: vi.fn(),
    useReviseWorkshopEstimate: vi.fn(),
    useSendWorkshopEstimateVersion: vi.fn(),
    fetchWorkshopEstimatePdfError: vi.fn(),
    fetchWorkshopOrderEstimate: vi.fn(),
  }
})
const authRole = vi.hoisted(() => ({ role: 'SALES' as FixtureRole }))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(authRole.role),
}))
vi.mock('@/api/auth-session', () => ({
  useAuthSession: () => ({ data: { activeRole: authRole.role } }),
}))
vi.mock('@/api/customers', () => ({ useCustomer: vi.fn(), useUpdateCustomer: vi.fn() }))
vi.mock('@/hooks/usePdfDownload', () => ({ usePdfDownload: vi.fn() }))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), loading: vi.fn().mockReturnValue('toast-id'), dismiss: vi.fn() },
}))

const versionMenu = (version: number) => `Mehr zu Version ${version}`
/** The names of the steps in the "⋯" of a version; closes it again. */
function versionSteps(version: number): string[] {
  openMoreMenu(versionMenu(version))
  const names = screen.getAllByRole('menuitem').map((item) => item.textContent ?? '')
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
  return names
}

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>

const ORDER_ID = 'order-1'
let queryClient = new QueryClient()
const SENT_AT = '2026-10-10T08:05:00.000Z'
const VALID_UNTIL = '2026-10-24T08:05:00.000Z'

/** The tracking fields of an overrun warning: detected, not yet told to the customer. */
const OVERRUN_TRACKING = {
  detected_at: '2026-10-12T08:00:00.000Z',
  notified_at: null,
  notified_channel: null,
  notified_amount_gross: null,
  customer_reaction: null,
  note: null,
  requires_customer_notice: true,
}

/** An overrun over the threshold, with no new lines, that the customer has not been told about. */
const OVERRUN_OVER_THRESHOLD = {
  ...OVERRUN_TRACKING,
  total_over_threshold: true,
  new_work_lines: false,
  approved_total_gross: '216.00',
  current_total_gross: '270.00',
  threshold_pct: '15.00',
  new_line_count: 0,
}

function summary(overrides: Partial<WorkshopEstimateVersionSummary>): WorkshopEstimateVersionSummary {
  return {
    id: 'v1',
    approval: null,
    revoked_approvals: [],
    version: 1,
    status: 'DRAFT',
    sent_at: null,
    sent_channel: null,
    valid_from: null,
    valid_until: null,
    total_net: null,
    total_tax: null,
    total_gross: null,
    snapshot_sha256: null,
    legal_text_version: null,
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: null,
    pdf_generation_error: null,
    customer_questions: [],
    ...overrides,
  }
}

const DRAFT_V1 = summary({ id: 'v1', version: 1, status: 'DRAFT' })
const DRAFT_V2 = summary({ id: 'v2', version: 2, status: 'DRAFT' })
const sentVersion = (id: string, version: number, overrides: Partial<WorkshopEstimateVersionSummary> = {}) =>
  summary({
    id,
    version,
    status: 'SENT',
    sent_at: SENT_AT,
    valid_until: VALID_UNTIL,
    total_gross: '216.00',
    pdf_generated_at: SENT_AT,
    ...overrides,
  })

function estimate(versions: WorkshopEstimateVersionSummary[], extra: Partial<WorkshopEstimate> = {}): WorkshopEstimate {
  return {
    id: 'est-1',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0001',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions,
    overrun_warning: null,
    send_enabled: false,
    customer_send_blockers: [],
    live_total_gross: '216.00',
    current_total_gross: null,
    deviation_pct: null,
    deviates: false,
    intake_question_required: false,
    remote_link_blocked: false,
    remote_link_order_possible: false,
    overrun_threshold_pct: '15.00',
    ...extra,
  }
}

/**
 * In-memory stand-in for the estimate API. The hook mocks read it at render time, so
 * each step of the flow test sees the state the previous step produced.
 */
const store: {
  versions: WorkshopEstimateVersionSummary[] | null
  sendEnabled: boolean
  intakeQuestionRequired?: boolean
  customerSendBlockers: WorkshopEstimate['customer_send_blockers']
  overrun: WorkshopEstimate['overrun_warning']
} = {
  versions: null,
  sendEnabled: false,
  customerSendBlockers: [],
  overrun: null,
}

const createMutateAsync = vi.fn(async (_input: string | { orderId: string }) => {
  store.versions = [DRAFT_V1]
  return estimate(store.versions, { workshop_order_id: ORDER_ID })
})
const reviseMutateAsync = vi.fn(async (_orderId: string) => {
  store.versions = [...(store.versions ?? []), DRAFT_V2]
  return { ...DRAFT_V2 } as WorkshopEstimateVersionDetail
})
const sendMutateAsync = vi.fn(async ({ versionId }: { orderId: string; versionId: string }) => {
  store.versions = (store.versions ?? []).map((version) => {
    if (version.id === versionId) {
      return sentVersion(version.id, version.version)
    }
    return version.status === 'SENT' ? { ...version, status: 'SUPERSEDED' as const } : version
  })
  return { ...DRAFT_V2 } as WorkshopEstimateVersionDetail
})
const downloadMock = vi.fn(async (_config?: unknown) => true)
const updateCustomerMutateAsync = vi.fn(async (_input: unknown) => ({ id: 'cust-1' }))

const CUSTOMER = { id: 'cust-1', type: 'PRIVATE' as const, first_name: 'Erika', last_name: 'Beispiel', email: 'erika@example.test' }
/** The customer record the send dialog reads. `contact_email_ok` is the stored contact confirmation. */
const customerRecord: { contact_email_ok: boolean } = { contact_email_ok: false }
let orderCustomer: typeof CUSTOMER | null = null

/** The customer the order panel gives the card when the leasing company approves (AUT-4588). */
function leasingApproves(driver: object, leasing: object): typeof CUSTOMER {
  return estimateCardCustomerOf({
    approver_kind: 'PAYER',
    customer: { ...CUSTOMER, ...driver },
    bill_to_customer: { ...CUSTOMER, id: 'cust-leasing', ...leasing },
  } as unknown as PayerOrder) as unknown as typeof CUSTOMER
}

function card(orderStatus = 'IN_PROGRESS', isLocked = false, orderRevision?: string): ReactElement {
  return (
    <WorkshopEstimateCard
      orderId={ORDER_ID}
      orderStatus={orderStatus}
      isLocked={isLocked}
      orderRevision={orderRevision}
      customer={orderCustomer}
      vehicleId='veh-1'
    />
  )
}

let initialPath = '/'
let approvalLimit: ApprovalLimitCheck | null = null

function withClient(ui: ReactElement): ReactElement {
  return (
    <MemoryRouter initialEntries={[initialPath]}>
      <QueryClientProvider client={queryClient}>
        <ApprovalLimitContext value={approvalLimit}>{ui}</ApprovalLimitContext>
      </QueryClientProvider>
    </MemoryRouter>
  )
}

/** Feeds the current store into the hook mocks. Call before every render or rerender. */
function syncStore(): void {
  const data =
    store.versions === null
      ? null
      : estimate(store.versions, {
          send_enabled: store.sendEnabled,
          intake_question_required: store.intakeQuestionRequired === true,
          customer_send_blockers: store.customerSendBlockers,
          overrun_warning: store.overrun,
        })
  asMock(estimateApi.useWorkshopOrderEstimate).mockReturnValue({
    data,
    isLoading: false,
    isError: false,
    error: null,
  })
  asMock(estimateApi.useWorkshopEstimateVersion).mockReturnValue({ data: undefined, isLoading: false })
}

function renderCard(orderStatus = 'IN_PROGRESS', isLocked = false) {
  syncStore()
  return render(withClient(card(orderStatus, isLocked)))
}

function rerenderCard(view: ReturnType<typeof render>, orderStatus = 'IN_PROGRESS', isLocked = false) {
  syncStore()
  view.rerender(withClient(card(orderStatus, isLocked)))
}

beforeEach(() => {
  queryClient = new QueryClient()
  initialPath = '/'
  approvalLimit = null
  store.versions = null
  store.sendEnabled = false
  store.intakeQuestionRequired = false
  store.customerSendBlockers = []
  store.overrun = null
  createMutateAsync.mockClear()
  reviseMutateAsync.mockClear()
  sendMutateAsync.mockClear()
  downloadMock.mockClear()
  updateCustomerMutateAsync.mockClear()
  authRole.role = 'SALES'
  orderCustomer = null
  customerRecord.contact_email_ok = false
  asMock(customersApi.useCustomer).mockImplementation((id: string) => ({
    data: id ? { ...CUSTOMER, contact_email_ok: customerRecord.contact_email_ok } : undefined,
    isLoading: false,
  }))
  asMock(customersApi.useUpdateCustomer).mockReturnValue({ mutateAsync: updateCustomerMutateAsync, isPending: false })
  asMock(estimateApi.useCreateWorkshopEstimate).mockReturnValue({ mutateAsync: createMutateAsync, isPending: false })
  asMock(estimateApi.useReviseWorkshopEstimate).mockReturnValue({ mutateAsync: reviseMutateAsync, isPending: false })
  asMock(estimateApi.useSendWorkshopEstimateVersion).mockReturnValue({
    mutateAsync: sendMutateAsync,
    isPending: false,
  })
  asMock(usePdfDownload).mockReturnValue({ download: downloadMock, isLoading: false, isDownloading: false })
  asMock(estimateApi.fetchWorkshopOrderEstimate).mockImplementation(async () => estimate(store.versions ?? []))
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('WorkshopEstimateCard', () => {
  it.each([
    ['APPROVED', 'Telefonisch beauftragt am'],
    ['DECLINED', 'Telefonisch abgelehnt am'],
  ] as const)('names time and recorder of a %s decision on the version row (AUT-3895)', (decision, headline) => {
    store.versions = [
      sentVersion('v1', 1, {
        status: decision,
        approval: {
          id: 'a1',
          channel: 'PHONE',
          decision,
          decided_at: SENT_AT,
          amount_quoted_gross: '192.00',
          customer_reaction: null,
          note: 'Anruf 10:12',
          recorded_by_user_id: 'user-1',
          recorded_by_name: 'Anna Berger',
          recorded_at: SENT_AT,
          customer_name: null,
          without_send: false,
          decline_reason: null,
          decline_comment: null,
        },
      }),
    ]
    renderCard()

    const line = screen.getByTestId('estimate-approval-1').textContent
    expect(line).toContain(`${headline} ${formatDateTime(SENT_AT)} · aufgenommen von Anna Berger`)
    expect(line).toContain('Anruf 10:12')
  })

  it('shows the exceeded intake approval limit of the order (AUT-3894)', () => {
    store.versions = [DRAFT_V1]
    approvalLimit = { limit_cents: 5000, current_gross: '113.05', exceeded: true, covers_approval: false, source: 'INTAKE', missing_gross: '0.00' }
    renderCard()

    expect(screen.getByTestId('approval-limit-line').textContent).toContain('Rückfrage nötig')
  })

  it('names the approved part next to the sent total of a partly approved version (AUT-3886)', () => {
    store.versions = [sentVersion('v1', 1, { status: 'APPROVED', total_gross: '280.07', approved_total_gross: '160.08' })]
    renderCard()

    expect(screen.getByText(/· freigegeben/).textContent).toContain('160,08')
  })

  it('offers creation on an open order without an estimate, and no PDF or send controls', () => {
    renderCard('INTAKE')

    expect(screen.getByRole('button', { name: 'Kostenvoranschlag erstellen' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'PDF herunterladen' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'An Kunden senden' })).toBeNull()
  })

  it('sends the owner override when creating an estimate for a fully blocked customer', async () => {
    authRole.role = 'OWNER'
    orderCustomer = { ...CUSTOMER, block_level: 'ALL', block_reason: 'Zahlungsverzug' } as typeof CUSTOMER
    renderCard('INTAKE')

    const create = screen.getByRole('button', { name: 'Kostenvoranschlag erstellen' })
    expect(create).toBeDisabled()
    fireEvent.click(screen.getByLabelText('Sperre als Inhaber übersteuern'))
    fireEvent.change(screen.getByLabelText('Grund für Aufhebung'), { target: { value: 'Barzahlung' } })
    expect(create).toBeEnabled()
    fireEvent.click(create)
    await waitFor(() =>
      expect(createMutateAsync).toHaveBeenCalledWith({
        orderId: ORDER_ID,
        overrideCustomerBlock: true,
        blockOverrideReason: 'Barzahlung',
      }),
    )
  })

  it('asks for the override for a blocked driver although the leasing company is not blocked (AUT-4588)', () => {
    authRole.role = 'OWNER'
    orderCustomer = leasingApproves({ block_level: 'ALL' }, {})
    renderCard('INTAKE')

    expect(screen.getByRole('button', { name: 'Kostenvoranschlag erstellen' })).toBeDisabled()
    expect(screen.getByLabelText('Sperre als Inhaber übersteuern')).toBeTruthy()
  })

  it('does not stop the creation for a blocked leasing company, as the API accepts it (AUT-4588)', () => {
    orderCustomer = leasingApproves({}, { block_level: 'ALL' })
    renderCard('INTAKE')

    expect(screen.getByRole('button', { name: 'Kostenvoranschlag erstellen' })).toBeEnabled()
  })

  it('keeps an invoiced order read-only: old versions stay downloadable, nothing new can be created', () => {
    store.versions = [sentVersion('v1', 1)]
    renderCard('INVOICED', true)

    expect(screen.queryByRole('button', { name: 'Neue Version erstellen' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'An Kunden senden' })).toBeNull()
    expect(versionSteps(1)).toContain('PDF herunterladen')
    expect(versionSteps(1)).not.toContain('Neue Version erstellen')
  })

  it('offers copy and discard on a draft, and only copy on a sent version (AUT-3893)', () => {
    store.versions = [DRAFT_V1]
    const view = renderCard()
    expect(versionSteps(1)).toEqual(['Für anderes Fahrzeug kopieren', 'Entwurf verwerfen'])

    store.versions = [sentVersion('v1', 1)]
    rerenderCard(view)
    expect(versionSteps(1)).toContain('Für anderes Fahrzeug kopieren')
    expect(versionSteps(1)).not.toContain('Entwurf verwerfen')
  })

  // AUT-2023: after invoicing, the open draft is not sendable and the card says so instead of a misleading tooltip.
  it('says the order is invoiced and offers no send button for an unsent draft', () => {
    store.versions = [DRAFT_V1]
    store.sendEnabled = true
    renderCard('INVOICED', true)

    expect(screen.getByTestId('estimate-order-closed-note').textContent).toBe(
      'Auftrag abgerechnet – KVA nicht mehr versendbar',
    )
    expect(screen.queryByRole('button', { name: 'An Kunden senden' })).toBeNull()
    expect(screen.queryByTitle('Versand an Kunden derzeit nicht verfügbar')).toBeNull()
  })

  it('says the order is completed for an unsent draft of a completed order', () => {
    store.versions = [DRAFT_V1]
    renderCard('COMPLETED')

    expect(screen.getByTestId('estimate-order-closed-note').textContent).toBe(
      'Auftrag abgeschlossen – KVA nicht mehr versendbar',
    )
    expect(screen.queryByRole('button', { name: 'An Kunden senden' })).toBeNull()
  })

  // AUT-1919
  it('offers the create button on a scheduled order', () => {
    store.versions = null
    renderCard('SCHEDULED')

    expect(screen.getByRole('button', { name: 'Kostenvoranschlag erstellen' })).toBeEnabled()
  })

  it.each(['COMPLETED', 'INVOICED'])('shows no card on a %s order that never had an estimate', (status) => {
    store.versions = null
    const { container } = renderCard(status)

    expect(container).toBeEmptyDOMElement()
  })

  it('shows no closed-order note while the order is still open', () => {
    store.versions = [DRAFT_V1]
    renderCard()

    expect(screen.queryByTestId('estimate-order-closed-note')).toBeNull()
  })

  it('disables sending while customer sending is off, and says why', () => {
    store.versions = [DRAFT_V1]
    renderCard()

    const send = screen.getByRole('button', { name: 'An Kunden senden' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    expect(
      screen.getByText(/Kundenversand deaktiviert\./),
    ).toBeTruthy()
    const infoBtn = screen.getByRole('button', { name: 'Hinweis zum Kundenversand anzeigen' })
    expect(infoBtn).toBeTruthy()
    fireEvent.click(infoBtn)
    expect(
      screen.getByText(/Der Versand an Kunden ist derzeit deaktiviert, bis die rechtlichen Texte freigegeben sind/),
    ).toBeTruthy()
  })

  it('disables sending a draft without lines, says why and jumps to task capture (AUT-1932)', () => {
    store.versions = [DRAFT_V1]
    store.sendEnabled = true
    syncStore()
    asMock(estimateApi.useWorkshopEstimateVersion).mockReturnValue({
      data: { draft_preview: { lines: [], totals: { total_gross: '0.00' } } },
      isLoading: false,
    })
    render(withClient(card('IN_PROGRESS', false)))

    expect((screen.getByRole('button', { name: 'An Kunden senden' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Zuerst Arbeit oder Teile erfassen')).toBeTruthy()
    const input = document.createElement('input')
    input.id = 'order-new-task-input'
    document.body.appendChild(input)
    fireEvent.click(screen.getByRole('button', { name: 'Zur Erfassung' }))
    expect(document.activeElement).toBe(input)
    input.remove()
  })

  it('keeps sending enabled once the draft has a line', () => {
    store.versions = [DRAFT_V1]
    store.sendEnabled = true
    syncStore()
    asMock(estimateApi.useWorkshopEstimateVersion).mockReturnValue({
      data: { draft_preview: { lines: [{ id: 'l1' }], totals: { total_gross: '10.00' } } },
      isLoading: false,
    })
    render(withClient(card('IN_PROGRESS', false)))

    expect((screen.getByRole('button', { name: 'An Kunden senden' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByTestId('estimate-no-lines-hint')).toBeNull()
  })

  it('blocks customer send when zero-price or claimed-fitment lines are present', () => {
    store.versions = [DRAFT_V1]
    store.sendEnabled = true
    store.customerSendBlockers = [
      {
        code: 'ZERO_UNIT_PRICE',
        source_line_id: 'line-1',
        item_no: 'PART-1',
        description: 'pilot customer washer',
      },
    ]

    renderCard()

    const send = screen.getByRole('button', { name: 'An Kunden senden' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    const note = screen.getByTestId('estimate-customer-send-blockers')
    expect(note).toHaveTextContent('Noch nicht versandbereit')
    expect(note).toHaveTextContent('Preis fehlt: pilot customer washer')
  })

  it('never offers a PDF for a DRAFT version', () => {
    store.versions = [DRAFT_V1]
    renderCard()

    expect(screen.queryByRole('button', { name: 'PDF herunterladen' })).toBeNull()
    expect(versionSteps(1)).not.toContain('PDF herunterladen')
    expect(downloadMock).not.toHaveBeenCalled()
  })

  it('shows the overrun banner with the threshold when the total exceeds the approved amount', () => {
    store.versions = [sentVersion('v1', 1)]
    syncStore()
    asMock(estimateApi.useWorkshopOrderEstimate).mockReturnValue({
      data: estimate(store.versions, {
        overrun_warning: {
          ...OVERRUN_TRACKING,
          total_over_threshold: true,
          new_work_lines: true,
          approved_total_gross: '216.00',
          current_total_gross: '270.00',
          threshold_pct: '15.00',
          new_line_count: 2,
        },
      }),
      isLoading: false,
      isError: false,
      error: null,
    })
    render(withClient(card()))

    const banner = screen.getByTestId('estimate-overrun-banner')
    expect(within(banner).getByText('Auftrag weicht vom Kostenvoranschlag ab')).toBeTruthy()
    // The amounts stand in the Kostenrahmen above the banner, not twice (AUT-2719).
    expect(within(banner).queryByText(/€\s270,00/)).toBeNull()
    expect(within(banner).getByText('Mehr als 15 % über dem freigegebenen Betrag.')).toBeTruthy()
    expect(within(banner).getByText('2 neue Positionen gegenüber dem freigegebenen Kostenvoranschlag.')).toBeTruthy()
  })

  it('marks the version the estimates list links to', () => {
    store.versions = [sentVersion('v1', 1), sentVersion('v2', 2)]
    initialPath = '/workshop/orders/o-1#estimate-version-2'
    renderCard()

    expect(screen.getByTestId('estimate-version-2').id).toBe('estimate-version-2')
    expect(screen.getByTestId('estimate-version-2').className).toContain('ring-2')
    expect(screen.getByTestId('estimate-version-1').className).not.toContain('ring-2')
  })

  it('answers an overrun in one step: the send dialog opens first and the revision is created on confirm', async () => {
    store.versions = [sentVersion('v1', 1)]
    asMock(estimateApi.useWorkshopOrderEstimate).mockReturnValue({
      data: estimate(store.versions, { overrun_warning: OVERRUN_OVER_THRESHOLD, send_enabled: true }),
      isLoading: false,
      isError: false,
      error: null,
    })
    render(withClient(card()))

    const banner = screen.getByTestId('estimate-overrun-banner')
    fireEvent.click(within(banner).getByRole('button', { name: 'Überarbeiteten Kostenvoranschlag senden' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Version 2 übergeben?')).toBeTruthy()
    expect(reviseMutateAsync).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    await waitFor(() => expect(reviseMutateAsync).toHaveBeenCalledWith(ORDER_ID))
    await waitFor(() =>
      expect(sendMutateAsync).toHaveBeenCalledWith({ orderId: ORDER_ID, versionId: 'v2', notifyCustomerByEmail: false, expectedTotalGross: '216.00' }),
    )
  })

  it('leaves no new draft version when the revised-send dialog is cancelled', async () => {
    store.versions = [sentVersion('v1', 1)]
    asMock(estimateApi.useWorkshopOrderEstimate).mockReturnValue({
      data: estimate(store.versions, { overrun_warning: OVERRUN_OVER_THRESHOLD, send_enabled: true }),
      isLoading: false,
      isError: false,
      error: null,
    })
    render(withClient(card()))

    fireEvent.click(within(screen.getByTestId('estimate-overrun-banner')).getByRole('button', { name: 'Überarbeiteten Kostenvoranschlag senden' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(reviseMutateAsync).not.toHaveBeenCalled()
    expect(sendMutateAsync).not.toHaveBeenCalled()
  })

  it('shows the open sent version in the banner and offers no further revision or notice', () => {
    store.versions = [sentVersion('v1', 1), sentVersion('v2', 2, { total_gross: '270.00' })]
    asMock(estimateApi.useWorkshopOrderEstimate).mockReturnValue({
      data: estimate(store.versions, { overrun_warning: OVERRUN_OVER_THRESHOLD, send_enabled: true }),
      isLoading: false,
      isError: false,
      error: null,
    })
    render(withClient(card()))

    const banner = screen.getByTestId('estimate-overrun-banner')
    const pending = within(banner).getByTestId('estimate-overrun-pending')
    expect(pending.textContent).toMatch(/Version 2 \(.*270,00.*\) gesendet am .*, Antwort des Kunden ausstehend/)
    expect(within(banner).getByRole('button', { name: 'Bestätigung erfassen' })).toBeTruthy()
    expect(within(banner).queryByRole('button', { name: 'Überarbeiteten Kostenvoranschlag senden' })).toBeNull()
    expect(within(banner).queryByRole('button', { name: 'Kunde informiert' })).toBeNull()
  })

  it('opens "Entscheidung ändern" on a decided version and shows the withdrawn decision (AUT-3892)', async () => {
    store.versions = [
      sentVersion('v1', 1, {
        status: 'DECLINED',
        approval: {
          id: 'ap-2',
          channel: 'PHONE',
          decision: 'DECLINED',
          decided_at: SENT_AT,
          amount_quoted_gross: '216.00',
          customer_reaction: null,
          note: 'Abgesagt',
          recorded_by_user_id: 'u1',
          recorded_by_name: 'Sam Berater',
          recorded_at: SENT_AT,
          customer_name: null,
          without_send: false,
          decline_reason: null,
          decline_comment: null,
        },
        revoked_approvals: [
          {
            id: 'ap-1',
            channel: 'PHONE',
            decision: 'APPROVED',
            decided_at: SENT_AT,
            revoked_at: SENT_AT,
            revoked_by_name: 'Sam Berater',
            revoke_reason: 'Falsch erfasst',
            revoked_by_customer: false,
          },
        ],
      }),
    ]
    renderCard()

    expect(screen.getByTestId('estimate-revoked-decisions').textContent).toContain('Sam Berater: Falsch erfasst')
    expect(screen.getByTestId('estimate-revoked-decisions').textContent).toContain(
      `Telefonisch beauftragt am ${formatDateTime(SENT_AT)}`,
    )
    await chooseFromMoreMenu(versionMenu(1), 'Entscheidung ändern')
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Entscheidung ändern · Version 1' })).toBeTruthy()
  })

  it('names no end of validity for a version that waits again after a withdrawal (AUT-3892)', () => {
    store.versions = [sentVersion('v1', 1, { valid_until: null })]
    renderCard()

    const row = screen.getByTestId('estimate-version-1').textContent
    expect(row).toContain('Gesendet')
    expect(row).not.toContain('gültig bis')
  })

  it('never calls a version approved on the phone without sending it "sent" (AUT-4737)', () => {
    store.versions = [
      sentVersion('v1', 1, {
        status: 'APPROVED',
        sent_at: null,
        sent_channel: null,
        valid_until: SENT_AT,
        approval: {
          id: 'ap-1',
          channel: 'PHONE',
          decision: 'APPROVED',
          decided_at: SENT_AT,
          amount_quoted_gross: '216.00',
          customer_reaction: 'AGREED',
          note: null,
          recorded_by_user_id: 'u1',
          recorded_by_name: 'Berta Berater',
          recorded_at: SENT_AT,
          customer_name: 'Erika Musterfrau',
          without_send: true,
          decline_reason: null,
          decline_comment: null,
        },
      }),
    ]
    renderCard()

    const row = screen.getByTestId('estimate-version-1').textContent
    expect(row).toContain('Nicht versendet')
    expect(row).not.toContain('Gesendet')
  })

  it('offers no change of a decision on a completed order (AUT-3892)', () => {
    store.versions = [
      sentVersion('v1', 1, {
        status: 'APPROVED',
        approval: { id: 'ap-1', channel: 'PHONE', decision: 'APPROVED', decided_at: SENT_AT } as WorkshopEstimateVersionSummary['approval'],
      }),
    ]
    renderCard('COMPLETED')
    expect(versionSteps(1)).not.toContain('Entscheidung ändern')
  })

  it('offers no one-step revision while customer sending is off', () => {
    store.versions = [sentVersion('v1', 1)]
    asMock(estimateApi.useWorkshopOrderEstimate).mockReturnValue({
      data: estimate(store.versions, { overrun_warning: OVERRUN_OVER_THRESHOLD, send_enabled: false }),
      isLoading: false,
      isError: false,
      error: null,
    })
    render(withClient(card()))

    const banner = screen.getByTestId('estimate-overrun-banner')
    expect(within(banner).queryByRole('button', { name: 'Überarbeiteten Kostenvoranschlag senden' })).toBeNull()
    expect(reviseMutateAsync).not.toHaveBeenCalled()
  })

  it('creates, sends, revises and sends again, and downloads each sent version as it was', async () => {
    const view = renderCard()

    // 1. Create: a DRAFT version 1 appears, and sending stays gated.
    fireEvent.click(screen.getByRole('button', { name: 'Kostenvoranschlag erstellen' }))
    await waitFor(() => expect(createMutateAsync).toHaveBeenCalledWith(ORDER_ID))
    rerenderCard(view)
    expect(screen.getByTestId('estimate-version-1').textContent).toContain('Entwurf')
    expect((screen.getByRole('button', { name: 'An Kunden senden' }) as HTMLButtonElement).disabled).toBe(true)

    // 2. Enable sending (legal copy approved) and send version 1 after confirmation.
    store.sendEnabled = true
    rerenderCard(view)
    fireEvent.click(screen.getByRole('button', { name: 'An Kunden senden' }))
    const firstDialog = await screen.findByRole('dialog')
    expect(within(firstDialog).getByText('Version 1 übergeben?')).toBeTruthy()
    fireEvent.click(within(firstDialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    await waitFor(() => expect(sendMutateAsync).toHaveBeenCalledWith({ orderId: ORDER_ID, versionId: 'v1', notifyCustomerByEmail: false, expectedTotalGross: '216.00' }))
    rerenderCard(view)
    expect(screen.getByTestId('estimate-version-1').textContent).toContain('Gesendet')

    // 3. Revise: a new DRAFT version 2 appears; version 1 is still listed and downloadable.
    await chooseFromMoreMenu(versionMenu(1), 'Neue Version erstellen')
    await waitFor(() => expect(reviseMutateAsync).toHaveBeenCalledWith(ORDER_ID))
    rerenderCard(view)
    expect(screen.getByTestId('estimate-version-2').textContent).toContain('Entwurf')
    expect(screen.getByTestId('estimate-version-1').textContent).toContain('Gesendet')

    // 4. Send version 2: version 1 is superseded and stays readable.
    fireEvent.click(screen.getByRole('button', { name: 'An Kunden senden' }))
    const secondDialog = await screen.findByRole('dialog')
    expect(within(secondDialog).getByText('Version 2 übergeben?')).toBeTruthy()
    fireEvent.click(within(secondDialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    await waitFor(() => expect(sendMutateAsync).toHaveBeenLastCalledWith({ orderId: ORDER_ID, versionId: 'v2', notifyCustomerByEmail: false, expectedTotalGross: '216.00' }))
    rerenderCard(view)
    expect(screen.getByTestId('estimate-version-1').textContent).toContain('Ersetzt')
    expect(screen.getByTestId('estimate-version-2').textContent).toContain('Gesendet')

    // Each counter hand-over already opened its PDF in the same step.
    expect(downloadMock).toHaveBeenCalledTimes(2)
    downloadMock.mockClear()

    // 5. Download the revised PDF, then the superseded one. Each uses its own URL and file name.
    await chooseFromMoreMenu(versionMenu(2), 'PDF herunterladen')
    await waitFor(() => expect(downloadMock).toHaveBeenCalledTimes(1))
    expect(downloadMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        postUrl: '/api/workshop/estimates/v2/pdf',
        getUrl: '/api/workshop/estimates/v2/pdf',
        filename: 'kostenvoranschlag_kv_2026_0001_v2.pdf',
      }),
    )

    await chooseFromMoreMenu(versionMenu(1), 'PDF herunterladen')
    await waitFor(() => expect(downloadMock).toHaveBeenCalledTimes(2))
    expect(downloadMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        postUrl: '/api/workshop/estimates/v1/pdf',
        filename: 'kostenvoranschlag_kv_2026_0001_v1.pdf',
      }),
    )

    // Each download polls its own version: the failure check reads that version's detail.
    const v2Config = downloadMock.mock.calls[0]?.[0] as unknown as { checkGenerationFailed: () => Promise<unknown> }
    const v1Config = downloadMock.mock.calls[1]?.[0] as unknown as { checkGenerationFailed: () => Promise<unknown> }
    await v2Config.checkGenerationFailed()
    await v1Config.checkGenerationFailed()
    expect(estimateApi.fetchWorkshopEstimatePdfError).toHaveBeenNthCalledWith(1, 'v2')
    expect(estimateApi.fetchWorkshopEstimatePdfError).toHaveBeenNthCalledWith(2, 'v1')
  })

  it('shows a translated failed-render message with a retry button', () => {
    store.versions = [
      sentVersion('v1', 1, {
        pdf_generated_at: null,
        pdf_generation_error: 'PDF generation failed. Please try again or contact support.',
      }),
    ]
    renderCard()

    const row = screen.getByTestId('estimate-version-1')
    expect(within(row).getByRole('alert').textContent).toContain('Das PDF konnte nicht erstellt werden. Bitte erneut versuchen.')
    expect(within(row).queryByText(/PDF generation failed/)).toBeNull()
    expect(within(row).getByRole('button', { name: 'Erneut versuchen' })).toBeTruthy()
    expect(versionSteps(1)).toContain('PDF herunterladen')
  })
})

describe('WorkshopEstimateCard send dialog', () => {
  function openSendDialog(intakeQuestionRequired = false) {
    store.intakeQuestionRequired = intakeQuestionRequired
    store.versions = [DRAFT_V1]
    store.sendEnabled = true
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'An Kunden senden' }))
    return screen.findByRole('dialog')
  }

  describe('visit question of the send dialog (AUT-3885)', () => {
    const PRINT = 'Drucken und aushändigen'
    const question = 'War der Kunde für diesen Auftrag im Betrieb?'

    it('WHEN no answer is needed THEN nothing is asked and nothing is sent along', async () => {
      orderCustomer = CUSTOMER
      const dialog = await openSendDialog()
      expect(within(dialog).queryByRole('radiogroup')).toBeNull()
      expect(within(dialog).getByRole('button', { name: PRINT })).toHaveProperty('disabled', false)
    })

    it.each([
      ['Ja', 'IN_PERSON'],
      ['Nein', 'REMOTE_ONLY'],
    ])('WHEN the question is open THEN sending waits for the answer, and %s is sent as %s', async (label, channel) => {
      orderCustomer = CUSTOMER
      const dialog = await openSendDialog(true)
      const print = within(dialog).getByRole('button', { name: PRINT })
      expect(within(dialog).getByRole('radiogroup', { name: question })).toBeTruthy()
      expect(print).toHaveProperty('disabled', true)
      expect(within(dialog).getByText('Frage zum Besuch beantworten.')).toBeTruthy()

      fireEvent.click(within(dialog).getByRole('radio', { name: label }))
      expect(within(dialog).queryByText('Frage zum Besuch beantworten.')).toBeNull()
      fireEvent.click(print)

      await waitFor(() =>
        expect(sendMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ intakeChannel: channel })),
      )
    })
  })

  it('shows the recipient, the validity and the snapshot note', async () => {
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = true
    const dialog = await openSendDialog()

    expect(within(dialog).getByText('erika@example.test')).toBeTruthy()
    expect(within(dialog).getByText('gültig 14 Tage ab Versand')).toBeTruthy()
    expect(within(dialog).getByText(/als Momentaufnahme festgeschrieben/)).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: 'Per E-Mail senden' }) as HTMLButtonElement).disabled).toBe(false)
    expect((within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('emails a customer whose address is already confirmed, without the confirmation box or a customer update', async () => {
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = true
    const dialog = await openSendDialog()

    expect(within(dialog).queryByRole('checkbox', { name: /Auftragskommunikation mitgeteilt/ })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Per E-Mail senden' }))

    await waitFor(() =>
      expect(sendMutateAsync).toHaveBeenCalledWith({ orderId: ORDER_ID, versionId: 'v1', notifyCustomerByEmail: true, expectedTotalGross: '216.00' }),
    )
    expect(downloadMock).not.toHaveBeenCalled()
    expect(updateCustomerMutateAsync).not.toHaveBeenCalled()
    // The send only queues the email, so the toast must not say it was delivered.
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Version 1 gesendet, die E-Mail an den Kunden wird versendet'),
    )
  })

  it('keeps the email button disabled until the contact confirmation is ticked, then confirms the address before sending', async () => {
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = false
    const dialog = await openSendDialog()

    const send = within(dialog).getByRole('button', { name: 'Per E-Mail senden' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    expect((within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(
      within(dialog).getByRole('checkbox', {
        name: 'Der Kunde hat mir diese E-Mail-Adresse für die Auftragskommunikation mitgeteilt.',
      }),
    )
    expect(send.disabled).toBe(false)
    fireEvent.click(send)

    await waitFor(() =>
      expect(sendMutateAsync).toHaveBeenCalledWith({ orderId: ORDER_ID, versionId: 'v1', notifyCustomerByEmail: true, expectedTotalGross: '216.00' }),
    )
    expect(updateCustomerMutateAsync).toHaveBeenCalledWith({ id: 'cust-1', data: { contact_email_ok: true } })
    expect(updateCustomerMutateAsync.mock.invocationCallOrder[0]).toBeLessThan(
      sendMutateAsync.mock.invocationCallOrder[0],
    )
  })

  it('hands over at the counter without a contact confirmation: no email, no customer update, the PDF opens in the same step', async () => {
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = false
    const dialog = await openSendDialog()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }))

    await waitFor(() =>
      expect(sendMutateAsync).toHaveBeenCalledWith({ orderId: ORDER_ID, versionId: 'v1', notifyCustomerByEmail: false, expectedTotalGross: '216.00' }),
    )
    expect(updateCustomerMutateAsync).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(downloadMock).toHaveBeenCalledWith(expect.objectContaining({ postUrl: expect.stringContaining('/v1/pdf') })),
    )
  })

  it('shows the stored channel on a sent version', () => {
    store.versions = [{ ...sentVersion('v1', 1), sent_channel: 'IN_PERSON' }, { ...sentVersion('v2', 2), sent_channel: 'EMAIL' }]
    renderCard()
    expect(screen.getByTestId('estimate-version-1').textContent).toContain('persönlich')
    expect(screen.getByTestId('estimate-version-2').textContent).toContain('per E-Mail')
  })

  it('blocks the email send when the customer has no address, and keeps the advisor-recorded send', async () => {
    orderCustomer = { ...CUSTOMER, email: null as unknown as string }
    asMock(customersApi.useCustomer).mockReturnValue({
      data: { ...CUSTOMER, email: null, contact_email_ok: false },
      isLoading: false,
    })
    const dialog = await openSendDialog()

    expect(within(dialog).getByText('Für den E-Mail-Versand fehlt die E-Mail-Adresse des Kunden.')).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: 'Per E-Mail senden' }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    await waitFor(() =>
      expect(sendMutateAsync).toHaveBeenCalledWith({ orderId: ORDER_ID, versionId: 'v1', notifyCustomerByEmail: false, expectedTotalGross: '216.00' }),
    )
  })

  it('keeps the dialog open and shows the mapped German text, not the raw server message, when the send is refused', async () => {
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = true
    sendMutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('x'), { status: 422, data: { code: 'ESTIMATE_VEHICLE_INCOMPLETE', message: 'Kennzeichen fehlt.' } }),
    )
    const dialog = await openSendDialog()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    expect(
      await within(dialog).findByText('Die Fahrzeugdaten sind unvollständig. Bitte ergänzen Sie sie vor dem Versand.'),
    ).toBeTruthy()
    expect(within(dialog).queryByText('Kennzeichen fehlt.')).toBeNull()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('falls back to a mapped German text when the server sends only a code', async () => {
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = true
    sendMutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('x'), { status: 503, data: { code: 'ESTIMATE_APPROVAL_LINK_UNAVAILABLE' } }),
    )
    const dialog = await openSendDialog()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    expect(await within(dialog).findByText(/Der Freigabe-Link kann derzeit nicht erstellt werden/)).toBeTruthy()
  })

  it('maps a pre-existing send gate to German copy instead of the generic text', async () => {
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = true
    sendMutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('x'), {
        status: 422,
        data: { code: 'ESTIMATE_CUSTOMER_INCOMPLETE', message: 'Customer details are incomplete for the estimate.' },
      }),
    )
    const dialog = await openSendDialog()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    expect(await within(dialog).findByText(/Die Kundendaten sind für den Versand unvollständig/)).toBeTruthy()
    expect(within(dialog).queryByText(/konnte nicht gesendet werden/)).toBeNull()
  })

  it('names the missing customer fields and links to the customer when the send is refused (AUT-2461)', async () => {
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = true
    sendMutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('x'), {
        status: 422,
        data: {
          code: 'ESTIMATE_CUSTOMER_INCOMPLETE',
          message: 'Customer details are incomplete for the estimate.',
          missingFields: ['address_street', 'address_zip', 'address_city'],
        },
      }),
    )
    const dialog = await openSendDialog()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    expect(await within(dialog).findByText('Kundendaten unvollständig: Straße, PLZ, Ort')).toBeTruthy()
    expect(within(dialog).queryByText(/address_/)).toBeNull()
    const link = within(dialog).getByRole('link', { name: 'Adresse ergänzen' })
    expect(link.getAttribute('href')).toBe(`/customers/${CUSTOMER.id}`)
  })

  it('maps a send to a completed order to German copy that says the order is closed', async () => {
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = true
    sendMutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('x'), {
        status: 409,
        data: { code: 'WORKSHOP_ORDER_NOT_ESTIMATABLE', message: 'Estimates can only be created or sent while the order is open.' },
      }),
    )
    const dialog = await openSendDialog()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    expect(await within(dialog).findByText(/Dieser Auftrag ist nicht mehr offen/)).toBeTruthy()
  })

  it('maps a refused role to German copy that names the missing permission', async () => {
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = true
    sendMutateAsync.mockRejectedValueOnce(
      Object.assign(new Error('x'), {
        status: 403,
        data: { code: 'ESTIMATE_ROLE_FORBIDDEN', message: 'Kostenvoranschlag actions require the owner, admin or sales role.' },
      }),
    )
    const dialog = await openSendDialog()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    expect(await within(dialog).findByText('Für diese Aktion fehlt Ihnen die Berechtigung.')).toBeTruthy()
  })
})

describe('WorkshopEstimateCard order refresh', () => {
  it('re-reads the estimate when the order tasks change, so the overrun warning stays current', () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    store.versions = [sentVersion('v1', 1)]
    syncStore()
    const view = render(withClient(card('IN_PROGRESS', false, '[]')))
    expect(invalidate).not.toHaveBeenCalled()

    view.rerender(withClient(card('IN_PROGRESS', false, '[{"id":"task-1"}]')))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: estimateApi.workshopEstimateKeys.all })
    expect(invalidate).toHaveBeenCalledTimes(1)

    // The same revision again does not trigger another read.
    view.rerender(withClient(card('IN_PROGRESS', false, '[{"id":"task-1"}]')))
    expect(invalidate).toHaveBeenCalledTimes(1)
  })
})

describe('overrun banner vs. settled line (AUT-2655)', () => {
  const SETTLED: WorkshopEstimateOverrunWarning = {
    ...OVERRUN_OVER_THRESHOLD,
    current_total_gross: '790.08',
    notified_at: '2026-12-14T10:00:00.000Z',
    notified_channel: 'PHONE' as const,
    notified_amount_gross: '790.08',
    customer_reaction: 'AGREED' as const,
    requires_customer_notice: false,
  }

  function renderWith(warning: WorkshopEstimateOverrunWarning) {
    store.versions = [sentVersion('v1', 1)]
    syncStore()
    asMock(estimateApi.useWorkshopOrderEstimate).mockReturnValue({
      data: estimate(store.versions, { overrun_warning: warning }),
      isLoading: false,
      isError: false,
      error: null,
    })
    render(withClient(card()))
  }

  it('shows only a neutral line when the customer agreed to the current total', () => {
    renderWith(SETTLED)

    expect(screen.queryByTestId('estimate-overrun-banner')).toBeNull()
    const line = screen.getByTestId('estimate-overrun-settled')
    expect(line).toHaveTextContent(/790,08/)
    expect(line).toHaveTextContent('Zugestimmt')
    expect(line.className).toContain('text-muted-foreground')
    expect(line.className).not.toMatch(/warning|destructive/)
    expect(line.querySelector('svg')).toBeNull()
  })

  // Same states as "computeEstimateDeviation" in core-api (workshop-estimate-list-deviation.spec.ts): the card
  // shows the banner exactly where the list says "Weicht ab", plus the declined exception.
  it.each<[string, WorkshopEstimateOverrunWarning, boolean, 'banner' | 'settled' | 'none']>([
    ['not notified', OVERRUN_OVER_THRESHOLD, true, 'banner'],
    [
      'total rose after the notice',
      { ...SETTLED, current_total_gross: '850.00', requires_customer_notice: true },
      true,
      'banner',
    ],
    ['agreed to the current total', SETTLED, false, 'settled'],
    ['declined', { ...SETTLED, customer_reaction: 'DECLINED' }, false, 'banner'],
    [
      'new lines only, not notified',
      { ...OVERRUN_OVER_THRESHOLD, total_over_threshold: false, new_work_lines: true, new_line_count: 1 },
      false,
      'none',
    ],
  ])('list and card agree: %s', (_name, warning, listDeviates, shown) => {
    renderWith(warning)

    expect(screen.queryByTestId('estimate-overrun-banner') !== null).toBe(shown === 'banner')
    expect(screen.queryByTestId('estimate-overrun-settled') !== null).toBe(shown === 'settled')
    expect(shown === 'banner').toBe(listDeviates || warning.customer_reaction === 'DECLINED')
  })
})

describe('describeEstimateOverrun', () => {
  it('describes only the parts that are flagged', () => {
    expect(
      describeEstimateOverrun({
        total_over_threshold: false,
        new_work_lines: true,
        approved_total_gross: '100.00',
        current_total_gross: '100.00',
        threshold_pct: '15.00',
        new_line_count: 1,
      }),
    ).toEqual(['1 neue Position gegenüber dem freigegebenen Kostenvoranschlag.'])
  })

  it('names only the threshold for the total, the amounts stand in the Kostenrahmen (AUT-2719)', () => {
    const [line] = describeEstimateOverrun({
      total_over_threshold: true,
      new_work_lines: false,
      approved_total_gross: '0.00',
      current_total_gross: '50.00',
      threshold_pct: '15.00',
      new_line_count: 0,
    })
    expect(line).toBe('Mehr als 15 % über dem freigegebenen Betrag.')
    expect(line).not.toContain('€')
  })
})

function CurrentSearch() {
  return <output>{useLocation().search}</output>
}

it('leaves the resume-waiting-tasks link for the panel to handle', () => {
  initialPath = '/?action=workOrder.resumeWaitingTasks'
  syncStore()
  render(withClient(<>{card()}<CurrentSearch /></>))

  expect(screen.getByRole('status')).toHaveTextContent('?action=workOrder.resumeWaitingTasks')
})

function CurrentUrl() {
  const location = useLocation()
  return <output data-testid='current-url'>{location.pathname + location.search}</output>
}

describe('next steps after the customer decided (AUT-1926)', () => {
  it('"Termin planen" opens the planner for this order and its vehicle once the estimate is approved', () => {
    store.versions = [{ ...sentVersion('v1', 1), status: 'APPROVED' }]
    syncStore()
    render(withClient(<>{card('INTAKE')}<CurrentUrl /></>))

    fireEvent.click(within(screen.getByTestId('estimate-next-steps')).getByRole('button', { name: 'Termin planen' }))

    expect(screen.getByTestId('current-url')).toHaveTextContent(
      `/workshop/planner?action=create&vehicleId=veh-1&orderId=${ORDER_ID}`,
    )
  })

  it('offers "Zur Abrechnung" instead after a decline and moves focus to the checkout bar', () => {
    store.versions = [{ ...sentVersion('v1', 1), status: 'DECLINED' }]
    renderCard()
    const footer = document.createElement('section')
    footer.id = 'order-checkout'
    footer.scrollIntoView = vi.fn()
    const billing = document.createElement('button')
    footer.appendChild(billing)
    document.body.appendChild(footer)

    const next = screen.getByTestId('estimate-next-steps')
    expect(within(next).queryByRole('button', { name: 'Termin planen' })).toBeNull()
    fireEvent.click(within(next).getByRole('button', { name: 'Zur Abrechnung' }))

    expect(billing).toHaveFocus()
    footer.remove()
  })

  it.each([
    ['not yet decided', 'INTAKE', false, 'SENT'],
    ['order already running', 'IN_PROGRESS', false, 'APPROVED'],
    ['locked order', 'INVOICED', true, 'APPROVED'],
  ] as const)('shows no next step: %s', (_name, orderStatus, isLocked, status) => {
    store.versions = [{ ...sentVersion('v1', 1), status }]
    renderCard(orderStatus, isLocked)
    expect(screen.queryByTestId('estimate-next-steps')).toBeNull()
  })
})

describe('WorkshopEstimateCard send gate (AUT-3874)', () => {
  const draft = () => {
    store.versions = [DRAFT_V2]
    store.sendEnabled = true
    orderCustomer = CUSTOMER
    customerRecord.contact_email_ok = true
  }

  it('shows the gross total the customer gets in the send dialog', async () => {
    draft()
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'An Kunden senden' }))

    const amount = await screen.findByTestId('estimate-send-amount')
    expect(amount.textContent?.replace(/\s/g, ' ')).toBe('Version 2 · € 216,00 brutto')
  })

  it('locks sending with a reason while a line field is invalid, and jumps to it', () => {
    draft()
    syncStore()
    render(
      withClient(
        <>
          <LineNumberInput kind='price' value={100} ariaLabel='Einzelpreis' onCommit={vi.fn()} />
          {card()}
        </>,
      ),
    )
    const price = screen.getByRole('textbox', { name: 'Einzelpreis' })
    fireEvent.change(price, { target: { value: 'abc' } })
    fireEvent.blur(price)

    expect(screen.getByRole('button', { name: 'An Kunden senden' })).toHaveProperty('disabled', true)
    expect(screen.getByText('Ungültiges Feld in den Positionen.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Zum Feld' }))
    expect(document.activeElement).toBe(price)

    fireEvent.change(price, { target: { value: '250' } })
    fireEvent.blur(price)
    expect(screen.getByRole('button', { name: 'An Kunden senden' })).toHaveProperty('disabled', false)
  })

  it('keeps the dialog buttons locked and hides the amount while the lines are being saved', async () => {
    draft()
    let finishSave = () => {}
    const save = new MutationObserver(queryClient, {
      mutationKey: workshopKeys.taskLineItemsSave(),
      mutationFn: () => new Promise<void>((resolve) => (finishSave = resolve)),
    })
    void save.mutate()
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'An Kunden senden' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Positionen werden gespeichert…')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Per E-Mail senden' })).toHaveProperty('disabled', true)
    expect(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' })).toHaveProperty('disabled', true)
    expect(within(dialog).queryByTestId('estimate-send-amount')).toBeNull()

    act(() => finishSave())
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Per E-Mail senden' })).toHaveProperty('disabled', false),
    )
    expect(sendMutateAsync).not.toHaveBeenCalled()
  })

})

describe('WorkshopEstimateCard change after send (AUT-3878)', () => {
  const sentAs = (currentTotal: string | null) =>
    sentVersion('v1', 1, {
      total_gross: '323.88',
      changed_since_send: currentTotal === null ? null : { current_total_gross: currentTotal },
    })
  const notice = () => screen.queryByTestId('estimate-sent-change')
  const text = () => notice()?.textContent?.replace(/\s/g, ' ')
  const newVersionButton = () => screen.queryByRole('button', { name: 'Neue Version senden' })

  beforeEach(() => {
    store.sendEnabled = true
  })

  it('names both totals once the order changed, and drops the hint when the change is taken back', () => {
    store.versions = [sentAs(null)]
    const view = renderCard()
    expect(notice()).toBeNull()

    store.versions = [sentAs('611.88')]
    rerenderCard(view)
    expect(text()).toContain('Auftrag seit dem Versand geändert: € 323,88 → € 611,88')
    expect(newVersionButton()).toBeTruthy()

    store.versions = [sentAs(null)]
    rerenderCard(view)
    expect(notice()).toBeNull()
    expect(newVersionButton()).toBeNull()
  })

  it('says that lines changed when the total stayed the same', () => {
    store.versions = [sentAs('323.88')]
    renderCard()
    expect(text()).toContain('Positionen seit dem Versand geändert, Summe € 323,88')
  })

  it('opens the send dialog for the next version', async () => {
    orderCustomer = CUSTOMER
    store.versions = [sentAs('611.88')]
    renderCard()
    fireEvent.click(newVersionButton()!)
    expect((await screen.findByTestId('estimate-send-amount')).textContent).toContain('Version 2')
    expect(reviseMutateAsync).not.toHaveBeenCalled()
  })

  it('shows the hint without a send button on a completed order', () => {
    store.versions = [sentAs('611.88')]
    renderCard('COMPLETED')
    expect(notice()).toBeTruthy()
    expect(newVersionButton()).toBeNull()
  })

  it('repeats the hint in the decision dialog and follows the order while it is open', async () => {
    store.versions = [sentAs('611.88')]
    const view = renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'Bestätigung erfassen' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('estimate-sent-change').textContent).toContain('611,88')

    store.versions = [sentAs(null)]
    rerenderCard(view)
    expect(within(screen.getByRole('dialog')).queryByTestId('estimate-sent-change')).toBeNull()
  })
  it('offers one send button when a sent version covers the overrun and lines then change (AUT-3878)', () => {
    store.versions = [
      { ...sentVersion('v1', 1), status: 'APPROVED' },
      sentVersion('v2', 2, { total_gross: '270.00', changed_since_send: { current_total_gross: '270.00' } }),
    ]
    store.overrun = OVERRUN_OVER_THRESHOLD
    renderCard()

    expect(screen.getByTestId('estimate-overrun-pending')).toBeTruthy()
    expect(notice()).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Neue Version senden|Überarbeiteten Kostenvoranschlag senden/ })).toHaveLength(1)
  })
})

describe('failed send (AUT-3899)', () => {
  const lost = () => new TypeError('Failed to fetch')
  const notDraft = () => Object.assign(new Error('x'), { status: 409, data: { code: 'ESTIMATE_NOT_DRAFT' } })
  const reread = (version: WorkshopEstimateVersionSummary) =>
    asMock(estimateApi.fetchWorkshopOrderEstimate).mockResolvedValue(estimate([version]))

  async function handOver() {
    store.versions = [DRAFT_V1]
    store.sendEnabled = true
    renderCard()
    fireEvent.click(screen.getByRole('button', { name: 'An Kunden senden' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Drucken und aushändigen' }))
    return dialog
  }

  it.each([
    ['the response is lost', lost],
    ['the version is no draft any more', notDraft],
  ])('closes the dialog and says the version is already sent when %s', async (_case, failure) => {
    sendMutateAsync.mockRejectedValueOnce(failure())
    reread(sentVersion('v1', 1))

    await handOver()

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(toast.info).toHaveBeenCalledWith('Version 1 ist bereits gesendet')
    expect(toast.success).not.toHaveBeenCalled()
    expect(sendMutateAsync).toHaveBeenCalledTimes(1)
    expect(downloadMock).toHaveBeenCalledTimes(1)
  })

  it('keeps the dialog and says it may be sent when the order cannot be read', async () => {
    sendMutateAsync.mockRejectedValueOnce(lost())
    asMock(estimateApi.fetchWorkshopOrderEstimate).mockRejectedValue(lost())

    const dialog = await handOver()

    expect(await within(dialog).findByText('Keine Verbindung. Vielleicht schon gesendet. Bitte neu laden.')).toBeTruthy()
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('keeps the dialog with the failure when the version is still a draft', async () => {
    sendMutateAsync.mockRejectedValueOnce(lost())
    reread(DRAFT_V1)

    const dialog = await handOver()

    expect(await within(dialog).findByText('Kostenvoranschlag konnte nicht gesendet werden.')).toBeTruthy()
    expect(toast.info).not.toHaveBeenCalled()
  })
})
