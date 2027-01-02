import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as publicApi from '@/api/public-estimate-approvals'
import { PublicEstimateApprovalError } from '@/api/public-estimate-approvals'
import type { PublicEstimateView, PublicWithdrawal, PublicWithdrawalTexts } from '@/api/public-estimate-approvals'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { PublicEstimateApprovalPage } from './PublicEstimateApprovalPage'

vi.mock('@/api/public-estimate-approvals', async () => {
  const actual = await vi.importActual<typeof import('@/api/public-estimate-approvals')>(
    '@/api/public-estimate-approvals',
  )
  return {
    ...actual,
    fetchPublicEstimate: vi.fn(),
    submitPublicEstimateDecision: vi.fn(),
    fetchPublicEstimateContact: vi.fn(),
    fetchPublicEstimateWithdrawal: vi.fn(),
    submitPublicEstimateWithdrawal: vi.fn(),
  }
})

const readView = vi.mocked(publicApi.fetchPublicEstimate)
const decide = vi.mocked(publicApi.submitPublicEstimateDecision)
const readStatus = vi.mocked(publicApi.fetchPublicEstimateWithdrawal)
const withdraw = vi.mocked(publicApi.submitPublicEstimateWithdrawal)

// Deliberately fake: the official wording is never written in this repository's tests.
const texts = (tag: string): PublicWithdrawalTexts => ({
  information: [`FAKE information paragraph ${tag}`],
  instruction: [`FAKE instruction paragraph ${tag}`],
  modelForm: [`FAKE model form paragraph ${tag}`],
  earlyStartConsent: `FAKE early start request ${tag}`,
})

const TERMS = { text_sha256: 'sha-1', de: texts('de'), en: texts('en') }

const VIEW: PublicEstimateView = {
  document: {
    estimate_number: 'KV-2026-0001',
    version: 1,
    issued_at: '2026-10-10T08:00:00.000Z',
    valid_from: '2026-10-10T08:00:00.000Z',
    valid_until: '2026-10-24T08:00:00.000Z',
    validity_days: 14,
    free_of_charge: false,
    price_display: 'GROSS',
  },
  seller: {
    name: 'Musterwerkstatt GmbH',
    address_street: 'Beispielgasse 1',
    address_zip: '1010',
    address_city: 'Wien',
    country_iso: 'AT',
    vat_id: null,
    tax_number: null,
  },
  customer: {
    type: 'PRIVATE',
    company_name: null,
    first_name: 'Erika',
    last_name: 'Beispiel',
    address_street: null,
    address_zip: null,
    address_city: null,
    address_country: null,
    vat_id: null,
  },
  vehicle: {
    make: 'Testmarke',
    model: 'Modell X',
    plate: 'W-12345',
    vin: null,
    year: 2019,
  },
  order: { order_number: 'WO-1', odometer: null },
  lines: [],
  totals: {
    total_net: '100.00',
    total_tax: '20.00',
    total_gross: '120.00',
    tax_breakdown: [],
  },
  legal: {
    text_version: 'v1',
    text_sha256: 'abc',
    paragraphs: ['FAKE estimate notice'],
  },
  tyre_report: null,
  decision: null,
  online_order_available: true,
  distance_contract: TERMS,
}

const APPROVED_VIEW: PublicEstimateView = {
  ...VIEW,
  distance_contract: null,
  decision: { decision: 'APPROVED', decided_at: '2027-01-02T09:00:00.000Z' },
}

const OPEN: PublicWithdrawal = {
  ends_at: '2027-01-18T23:00:00.000Z',
  open: true,
  withdrawn_at: null,
  receipt_email: false,
  order_number: 'WO-1',
  plate: 'W-12345',
  customer_name: 'Maria Muster',
  receipt_address: 'm***@example.at',
}

const WITHDRAWN: PublicWithdrawal = {
  ...OPEN,
  open: false,
  withdrawn_at: '2027-01-03T10:15:00.000Z',
  receipt_email: true,
}

const ORDER = 'Zahlungspflichtig beauftragen'
const START = 'Vertrag widerrufen'
const CONFIRM = 'Widerruf bestätigen'
const NEXT_STEP = 'Wir melden uns wegen des Termins.'

const apiError = (status: number, code: string | null = null) => new PublicEstimateApprovalError(status, code, '')
const earlyStartBox = () => screen.getByRole('checkbox', { name: /FAKE early start request/ })

async function open(view: PublicEstimateView) {
  readView.mockResolvedValue(view)
  render(<PublicEstimateApprovalPage token='tok-1' />)
  await screen.findByRole('heading', { name: /KV-2026-0001/ })
}

function tickRequired() {
  fireEvent.click(
    screen.getByRole('checkbox', {
      name: 'Ich habe die oben stehenden Hinweise gelesen.',
    }),
  )
  fireEvent.click(screen.getByRole('checkbox', { name: /unverbindliche Erklärung/ }))
}

async function confirmWithdrawal() {
  fireEvent.click(await screen.findByRole('button', { name: START }))
  fireEvent.click(screen.getByRole('button', { name: CONFIRM }))
}

beforeEach(async () => {
  vi.resetAllMocks()
  vi.mocked(publicApi.fetchPublicEstimateContact).mockResolvedValue({
    phone: null,
  })
  readStatus.mockResolvedValue(null)
  decide.mockResolvedValue({
    decision: 'APPROVED',
    decided_at: '2027-01-02T09:00:00.000Z',
  })
  await ensureNamespaceLoaded('workshop')
  await changeUiLanguage('de')
})

afterEach(() => {
  cleanup()
})

describe('PublicEstimateApprovalPage: withdrawal information before a remote order (AUT-4239)', () => {
  it('shows information, instruction and model form before the order button, with an unticked voluntary box', async () => {
    await open(VIEW)
    const button = screen.getByRole('button', { name: ORDER })
    for (const name of ['information', 'instruction', 'model form']) {
      const paragraph = screen.getByText(`FAKE ${name} paragraph de`)
      expect(paragraph.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(paragraph.closest('details')).toBeNull()
    }
    expect(earlyStartBox().getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(/^Freiwillig\./)).toBeTruthy()
  })

  it('orders without the early start tick and sends the text hash', async () => {
    await open(VIEW)
    tickRequired()
    fireEvent.click(screen.getByRole('button', { name: ORDER }))
    await waitFor(() => expect(decide).toHaveBeenCalled())
    expect(decide.mock.calls[0][1]).toMatchObject({
      withdrawal_text_sha256: 'sha-1',
      early_start_requested: false,
    })
  })

  it('sends the early start request when the customer ticks it', async () => {
    await open(VIEW)
    tickRequired()
    fireEvent.click(earlyStartBox())
    fireEvent.click(screen.getByRole('button', { name: ORDER }))
    await waitFor(() => expect(decide).toHaveBeenCalled())
    expect(decide.mock.calls[0][1]).toMatchObject({
      early_start_requested: true,
    })
  })

  it('shows nothing of it without a distance contract (companies, customers in the shop)', async () => {
    await open({ ...VIEW, distance_contract: null })
    expect(screen.queryByTestId('distance-terms')).toBeNull()
    expect(screen.queryByRole('checkbox', { name: /FAKE early start/ })).toBeNull()
    tickRequired()
    fireEvent.click(screen.getByRole('button', { name: ORDER }))
    await waitFor(() => expect(decide).toHaveBeenCalled())
    expect(decide.mock.calls[0][1]).not.toHaveProperty('withdrawal_text_sha256')
    expect(decide.mock.calls[0][1]).not.toHaveProperty('early_start_requested')
  })

  it('shows an English reader the English texts with the German original available', async () => {
    await changeUiLanguage('en')
    await open({ ...VIEW, document: { ...VIEW.document, language: 'en' } })
    expect(screen.getByText('FAKE instruction paragraph en').closest('details')).toBeNull()
    expect(screen.getByText('FAKE instruction paragraph de').closest('details')).not.toBeNull()
    expect(screen.getByRole('checkbox', { name: 'FAKE early start request en' })).toBeTruthy()
  })

  it('tells an English reader when only the German texts exist', async () => {
    await changeUiLanguage('en')
    await open({
      ...VIEW,
      document: { ...VIEW.document, language: 'en' },
      distance_contract: { ...TERMS, en: null },
    })
    const terms = screen.getByTestId('distance-terms')
    expect(terms.textContent).toContain('No approved English translation')
    expect(terms.textContent).toContain('FAKE instruction paragraph de')
  })

  it('reads the link again and unticks the box when the texts changed', async () => {
    await open(VIEW)
    tickRequired()
    fireEvent.click(earlyStartBox())
    decide.mockRejectedValue(apiError(409, 'ESTIMATE_WITHDRAWAL_TEXT_CHANGED'))
    readView.mockResolvedValue({
      ...VIEW,
      distance_contract: { text_sha256: 'sha-2', de: texts('new'), en: null },
    })
    fireEvent.click(screen.getByRole('button', { name: ORDER }))

    await screen.findByText('FAKE instruction paragraph new')
    expect(await screen.findByText(/Die Informationen haben sich geändert/)).toBeTruthy()
    expect(earlyStartBox().getAttribute('aria-checked')).toBe('false')
  })
})

describe('PublicEstimateApprovalPage: withdrawal (AUT-4239)', () => {
  it('withdraws in two steps right after the order and shows the receipt with date and time', async () => {
    await open(VIEW)
    readStatus.mockResolvedValue(OPEN)
    withdraw.mockResolvedValue(WITHDRAWN)
    tickRequired()
    fireEvent.click(screen.getByRole('button', { name: ORDER }))

    fireEvent.click(await screen.findByRole('button', { name: START }))
    expect(screen.getByText(NEXT_STEP)).toBeTruthy()
    expect(withdraw).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: CONFIRM }))

    const receipt = await screen.findByTestId('withdrawal-receipt')
    expect(receipt.textContent).toMatch(/Widerruf eingegangen am 03\.01\.2027, 11:15 Uhr\./)
    expect(receipt.textContent).toContain('Auftrag WO-1')
    expect(receipt.textContent).toContain('per E-Mail geschickt')
    expect(screen.queryByText(NEXT_STEP)).toBeNull()
    expect(screen.queryByRole('button', { name: START })).toBeNull()
  })

  it('shows name and receipt address before the confirmation is sent', async () => {
    readStatus.mockResolvedValue(OPEN)
    await open(APPROVED_VIEW)
    fireEvent.click(await screen.findByRole('button', { name: START }))

    const details = screen.getByTestId('withdrawal-confirm-details')
    expect(details.textContent).toContain('Maria Muster')
    expect(details.textContent).toContain('m***@example.at')
  })

  it('can go back from the confirmation step without withdrawing', async () => {
    readStatus.mockResolvedValue(OPEN)
    await open(APPROVED_VIEW)
    fireEvent.click(await screen.findByRole('button', { name: START }))
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }))
    expect(screen.getByRole('button', { name: START })).toBeTruthy()
    expect(withdraw).not.toHaveBeenCalled()
  })

  it('offers the withdrawal with its last day when the link is opened again', async () => {
    readStatus.mockResolvedValue(OPEN)
    await open(APPROVED_VIEW)
    expect(await screen.findByRole('button', { name: START })).toBeTruthy()
    expect(screen.getByTestId('withdrawal').textContent).toContain('Widerruf möglich bis 18.01.2027, 23:59 Uhr.')
  })

  it('shows the recorded receipt after a reload and no appointment promise', async () => {
    readStatus.mockResolvedValue({ ...WITHDRAWN, receipt_email: false })
    await open(APPROVED_VIEW)
    const receipt = await screen.findByTestId('withdrawal-receipt')
    expect(receipt.textContent).toContain('Bitte speichern Sie diese Seite')
    expect(screen.queryByText(NEXT_STEP)).toBeNull()
  })

  it('shows nothing when the status is null', async () => {
    await open(APPROVED_VIEW)
    await waitFor(() => expect(readStatus).toHaveBeenCalled())
    expect(screen.queryByTestId('withdrawal')).toBeNull()
    expect(screen.getByText(NEXT_STEP)).toBeTruthy()
  })

  it('shows nothing after the period', async () => {
    readStatus.mockResolvedValue({ ...OPEN, open: false })
    await open(APPROVED_VIEW)
    await waitFor(() => expect(readStatus).toHaveBeenCalled())
    expect(screen.queryByTestId('withdrawal')).toBeNull()
  })

  it('does not ask about a declined estimate', async () => {
    await open({
      ...APPROVED_VIEW,
      decision: {
        decision: 'DECLINED',
        decided_at: '2027-01-02T09:00:00.000Z',
      },
    })
    expect(readStatus).not.toHaveBeenCalled()
  })

  it('shows the receipt when the response was lost but the withdrawal is stored', async () => {
    readStatus.mockResolvedValueOnce(OPEN).mockResolvedValue(WITHDRAWN)
    withdraw.mockRejectedValue(apiError(0))
    await open(APPROVED_VIEW)
    await confirmWithdrawal()
    expect(await screen.findByTestId('withdrawal-receipt')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says that nothing was saved when the status still shows an open order', async () => {
    readStatus.mockResolvedValue(OPEN)
    withdraw.mockRejectedValue(apiError(500))
    await open(APPROVED_VIEW)
    await confirmWithdrawal()
    expect((await screen.findByRole('alert')).textContent).toContain('Der Widerruf wurde nicht gespeichert.')
    expect(screen.getByRole('button', { name: CONFIRM })).toBeTruthy()
  })

  it('says that the withdrawal may have arrived when the status cannot be read again', async () => {
    readStatus.mockResolvedValueOnce(OPEN).mockRejectedValue(apiError(0))
    withdraw.mockRejectedValue(apiError(0))
    await open(APPROVED_VIEW)
    await confirmWithdrawal()
    expect((await screen.findByRole('alert')).textContent).toContain('vielleicht schon angekommen')
  })

  it('says that the period has ended', async () => {
    readStatus.mockResolvedValueOnce(OPEN).mockResolvedValue(null)
    withdraw.mockRejectedValue(apiError(410, 'ESTIMATE_WITHDRAWAL_PERIOD_ENDED'))
    await open(APPROVED_VIEW)
    await confirmWithdrawal()
    expect((await screen.findByRole('alert')).textContent).toContain('Die Frist für den Widerruf ist abgelaufen.')
    expect(screen.queryByRole('button', { name: CONFIRM })).toBeNull()
  })

  it.each([
    ['a company or an in-shop customer', false],
    ['an older answer without the field', undefined],
  ])('says nothing about a failed status check for %s', async (_name, flag) => {
    readStatus.mockRejectedValue(apiError(500))
    await open({ ...APPROVED_VIEW, has_distance_contract: flag })
    await waitFor(() => expect(readStatus).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByTestId('withdrawal')).toBeNull()
    expect(screen.getByText(NEXT_STEP)).toBeTruthy()
  })

  it('still offers an open withdrawal when the read result does not announce a contract', async () => {
    readStatus.mockResolvedValue(OPEN)
    await open({ ...APPROVED_VIEW, has_distance_contract: false })
    expect(await screen.findByRole('button', { name: START })).toBeTruthy()
    expect(readStatus).toHaveBeenCalledTimes(1)
  })

  it('offers to check again right after a remote order when the status cannot be read', async () => {
    readStatus.mockRejectedValue(apiError(500))
    await open(VIEW)
    tickRequired()
    fireEvent.click(screen.getByRole('button', { name: ORDER }))
    expect(await screen.findByRole('button', { name: 'Erneut prüfen' })).toBeTruthy()
    expect(readStatus).toHaveBeenCalledTimes(1)
  })

  it('offers to check again when the status cannot be read', async () => {
    readStatus.mockRejectedValueOnce(apiError(500)).mockResolvedValue(OPEN)
    await open({ ...APPROVED_VIEW, has_distance_contract: true })
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut prüfen' }))
    expect(await screen.findByRole('button', { name: START })).toBeTruthy()
    expect(readStatus).toHaveBeenCalledTimes(2)
  })

  it('withdraws from an expired or replaced link', async () => {
    readView.mockRejectedValue(apiError(410, 'ESTIMATE_APPROVAL_SUPERSEDED'))
    readStatus.mockResolvedValue(OPEN)
    withdraw.mockResolvedValue(WITHDRAWN)
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await confirmWithdrawal()
    expect(await screen.findByTestId('withdrawal-receipt')).toBeTruthy()
    expect(screen.getByText(/neuere Version/)).toBeTruthy()
    expect(withdraw).toHaveBeenCalledTimes(1)
  })

  it('offers no withdrawal on an unknown link', async () => {
    readView.mockRejectedValue(apiError(404))
    readStatus.mockRejectedValue(apiError(404))
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByText('Dieser Link ist nicht gültig.')
    await waitFor(() => expect(readStatus).toHaveBeenCalled())
    expect(screen.queryByTestId('withdrawal')).toBeNull()
  })
})
