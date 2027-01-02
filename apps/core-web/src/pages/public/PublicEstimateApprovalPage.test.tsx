import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as publicApi from '@/api/public-estimate-approvals'
import type { PublicEstimateView } from '@/api/public-estimate-approvals'
import { changeUiLanguage, ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { PublicEstimateApprovalPage } from './PublicEstimateApprovalPage'
import { preferredPageLanguage } from './public-estimate-language'
import { readApprovalToken } from './PublicEstimateApprovalRoot'

vi.mock('@/api/public-estimate-approvals', async () => {
  const actual = await vi.importActual<typeof import('@/api/public-estimate-approvals')>('@/api/public-estimate-approvals')
  return {
    ...actual,
    fetchPublicEstimate: vi.fn(),
    submitPublicEstimateDecision: vi.fn(),
    askPublicEstimateQuestion: vi.fn(),
    fetchPublicEstimateContact: vi.fn(),
    quotePublicEstimateSelection: vi.fn(),
    fetchPublicEstimatePdf: vi.fn(),
    fetchPublicEstimateWithdrawal: vi.fn(),
  }
})

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>

const VIEW: PublicEstimateView = {
  document: {
    estimate_number: 'KV-2026-0001',
    version: 2,
    issued_at: '2026-10-10T08:00:00.000Z',
    valid_from: '2026-10-10T08:00:00.000Z',
    valid_until: '2026-10-24T08:05:00.000Z',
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
    vat_id: 'ATU00000000',
    tax_number: null,
  },
  customer: {
    type: 'PRIVATE',
    company_name: null,
    first_name: 'Erika',
    last_name: 'Beispiel',
    address_street: 'Testweg 2',
    address_zip: '4020',
    address_city: 'Linz',
    address_country: 'AT',
    vat_id: null,
  },
  vehicle: { make: 'Testmarke', model: 'Modell X', plate: 'W-12345', vin: null, year: 2019 },
  order: { order_number: 'WO-1', odometer: 123456 },
  lines: [
    {
      type: 'LABOR',
      item_no: 'A1',
      description: 'Bremsen prüfen',
      quantity: '2',
      unit_price: '50.00',
      tax_rate: '20.00',
      net: '100.00',
      tax: '20.00',
      gross: '120.00',
    },
  ],
  totals: { total_net: '100.00', total_tax: '20.00', total_gross: '120.00', tax_breakdown: [] },
  legal: { text_version: 'v1', text_sha256: 'abc', paragraphs: ['Dieser Kostenvoranschlag ist unverbindlich.'] },
  tyre_report: null,
  decision: null,
  online_order_available: true,
}

const APPROVE_LABEL = 'Zahlungspflichtig beauftragen'

async function renderLoaded() {
  asMock(publicApi.fetchPublicEstimate).mockResolvedValue(VIEW)
  render(<PublicEstimateApprovalPage token='tok-1' />)
  await screen.findByRole('heading', { name: /Kostenvoranschlag KV-2026-0001/ })
}

function typeName(first: string, last: string) {
  fireEvent.change(screen.getByLabelText('Vorname *'), { target: { value: first } })
  fireEvent.change(screen.getByLabelText('Nachname *'), { target: { value: last } })
}

function tickAndName() {
  fireEvent.click(screen.getByRole('checkbox', { name: 'Ich habe die oben stehenden Hinweise gelesen.' }))
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'Ich bestätige die unverbindliche Erklärung für Verbraucher (KSchG § 5 Abs. 2).' }),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  asMock(publicApi.fetchPublicEstimateContact).mockResolvedValue({ phone: null })
})

afterEach(() => {
  cleanup()
})

describe('PublicEstimateApprovalPage', () => {
  it('shows a rounding row so the gross lines add up to the total (AUT-2528)', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      lines: [
        { ...VIEW.lines[0], gross: '215.97' },
        { ...VIEW.lines[0], item_no: 'A2', gross: '44.46' },
        { ...VIEW.lines[0], item_no: 'A3', gross: '9.99' },
      ],
      totals: { ...VIEW.totals, total_gross: '270.42', rounding_amount: '-0.01' },
    })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByRole('heading', { name: /Kostenvoranschlag KV-2026-0001/ })
    expect(screen.getByText('Rundung')).toBeTruthy()
    expect(document.body.textContent).toMatch(/-\s*€\s*0,01/)
  })

  it('shows the rounding row in NET display too, so net + VAT + rounding = gross', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      document: { ...VIEW.document, price_display: 'NET_WITH_VAT' },
      totals: { ...VIEW.totals, total_net: '225.36', total_tax: '45.07', total_gross: '270.42', rounding_amount: '-0.01' },
    } as PublicEstimateView)
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByRole('heading', { name: /Kostenvoranschlag KV-2026-0001/ })
    expect(screen.getByText('Rundung')).toBeTruthy()
    expect(document.body.textContent).toMatch(/-\s*€\s*0,01/)
  })

  it('shows no rounding row without a rounding amount', async () => {
    await renderLoaded()
    expect(screen.queryByText('Rundung')).toBeNull()
  })

  it('loads the lazy workshop namespace and renders German copy instead of raw i18n keys', async () => {
    i18n.removeResourceBundle('de', 'workshop')
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue(VIEW)

    render(<PublicEstimateApprovalPage token='tok-1' />)

    await screen.findByRole('heading', { name: /Kostenvoranschlag KV-2026-0001/ })
    expect(document.body.textContent).not.toMatch(/publicEstimateApproval\./)

    await ensureNamespaceLoaded('workshop')
  })

  it('does not repeat the validity or free-of-charge notice next to the legal text (AUT-1935)', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      document: { ...VIEW.document, free_of_charge: true },
      legal: {
        ...VIEW.legal,
        paragraphs: ['Die Erstellung dieses Kostenvoranschlags ist für Sie kostenlos.', 'Gültig bis 24.10.2026, 10:05 Uhr.'],
      },
    })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByRole('heading', { name: /Kostenvoranschlag KV-2026-0001/ })

    expect(screen.getAllByText(/kostenlos/)).toHaveLength(1)
    expect(screen.getAllByText(/Gültig bis/)).toHaveLength(1)
    expect(screen.getByTestId('legal-paragraphs').textContent).toContain('kostenlos')
  })

  it('sizes the page root with dvh, not min-h-screen (AUT-2270)', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue(VIEW)

    const { container } = render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByRole('heading', { name: /Kostenvoranschlag KV-2026-0001/ })

    const root = container.querySelector('main') as HTMLElement
    expect(root.className).toContain('min-h-dvh')
    expect(root.className).not.toMatch(/min-h-screen|100vh/)
  })

  it('reads the token from the path after /approve/', () => {
    expect(readApprovalToken('/approve/abc%20d')).toBe('abc d')
    expect(readApprovalToken('/approve/abc/extra')).toBe('abc')
  })

  it('shows the estimate, with the legal text above the buttons', async () => {
    await renderLoaded()

    expect(screen.getByText('Version 2')).toBeTruthy()
    expect(screen.getByText('Musterwerkstatt GmbH')).toBeTruthy()
    expect(screen.getByText('Erika Beispiel')).toBeTruthy()
    expect(screen.getByText(/Testmarke Modell X/)).toBeTruthy()
    expect(screen.getByText('Bremsen prüfen')).toBeTruthy()
    expect(screen.getByText(/Summe netto/)).toBeTruthy()
    expect(screen.getByText(/Summe brutto/)).toBeTruthy()

    const legal = screen.getByTestId('legal-paragraphs')
    const approve = screen.getByRole('button', { name: APPROVE_LABEL })
    expect(legal.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
    expect(asMock(publicApi.fetchPublicEstimate)).toHaveBeenCalledTimes(1)
  })

  it('shows no net unit price labelled brutto in gross display, and keeps it in net display', async () => {
    await renderLoaded()
    expect(screen.queryByText(/50,00/)).toBeNull()
    expect(screen.queryByText(/\(brutto\)/)).toBeNull()
    expect(screen.getByText('2 Std.')).toBeTruthy()
    expect(screen.getAllByText(/120,00/).length).toBeGreaterThan(0)
    cleanup()
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      document: { ...VIEW.document, price_display: 'NET' },
    })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByRole('heading', { name: /Kostenvoranschlag KV-2026-0001/ })
    expect(screen.getByText(/2 Std\. × .*50,00.*\(netto\)/)).toBeTruthy()
  })

  it('shows the hours unit only on labor lines, not on parts', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      lines: [...VIEW.lines, { ...VIEW.lines[0], type: 'PART', item_no: 'P1', description: 'Bremsscheibe', quantity: '4' }],
    })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByRole('heading', { name: /Kostenvoranschlag KV-2026-0001/ })
    const items = screen.getAllByRole('listitem').map((li) => li.textContent ?? '')
    expect(items.filter((text) => text.includes('Std.'))).toHaveLength(1)
    expect(items.find((text) => text.includes('Bremsscheibe'))).not.toContain('Std.')
  })

  it('sets the title and the noindex and no-referrer meta tags, and removes them on unmount', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue(VIEW)
    const view = render(<PublicEstimateApprovalPage token='tok-1' />)

    expect(document.title).toBe('Kostenvoranschlag')
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow')
    expect(document.head.querySelector('meta[name="referrer"]')?.getAttribute('content')).toBe('no-referrer')

    view.unmount()
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull()
    expect(document.head.querySelector('meta[name="referrer"]')).toBeNull()
  })

  it.each([
    [404, 'Dieser Link ist nicht gültig.'],
    [410, 'Dieser Link ist abgelaufen oder wurde bereits verwendet.'],
    [409, 'Dieser Kostenvoranschlag kann nicht mehr beauftragt oder abgelehnt werden.'],
    [429, 'Zu viele Anfragen. Bitte versuchen Sie es später erneut.'],
    [0, 'Der Kostenvoranschlag konnte nicht geladen werden. Bitte versuchen Sie es später erneut.'],
    [500, 'Der Kostenvoranschlag konnte nicht geladen werden. Bitte versuchen Sie es später erneut.'],
  ])('maps a %s load failure to German copy', async (status, message) => {
    asMock(publicApi.fetchPublicEstimate).mockRejectedValue(new publicApi.PublicEstimateApprovalError(status, null, 'x'))
    render(<PublicEstimateApprovalPage token='tok-1' />)

    expect(await screen.findByText(message)).toBeTruthy()
    expect(screen.queryByRole('button', { name: APPROVE_LABEL })).toBeNull()
  })

  it('WHEN the page opens THEN the customer name is proposed and both parts are required', async () => {
    await renderLoaded()
    const first = screen.getByLabelText('Vorname *') as HTMLInputElement
    const last = screen.getByLabelText('Nachname *') as HTMLInputElement
    expect([first.value, last.value]).toEqual(['Erika', 'Beispiel'])
    expect(first.getAttribute('aria-required')).toBe('true')
    expect(last.getAttribute('aria-required')).toBe('true')
  })

  it('keeps the order button disabled until both boxes are ticked and first and last name are entered', async () => {
    await renderLoaded()
    const order = screen.getByRole('button', { name: APPROVE_LABEL }) as HTMLButtonElement
    typeName('', '')
    tickAndName()
    expect(order.disabled).toBe(true)
    typeName('xx', '')
    expect(order.disabled).toBe(true)
    typeName('Er', 'B')
    expect(order.disabled).toBe(true)
    typeName('Erika', 'Beispiel')
    expect(order.disabled).toBe(false)
  })

  it('names what is still missing for the order and drops each item once done', async () => {
    await renderLoaded()
    typeName('', '')
    const hint = () => screen.queryByTestId('approval-missing')?.textContent
    expect(hint()).toBe('Noch nötig: Hinweise bestätigen, Erklärung bestätigen, Vor- und Nachname eintragen')
    expect(screen.getByRole('button', { name: APPROVE_LABEL }).getAttribute('aria-describedby')).toBe(
      'approval-missing approval-order-summary',
    )

    fireEvent.click(screen.getByText('Ich habe die oben stehenden Hinweise gelesen.'))
    expect(hint()).toBe('Noch nötig: Erklärung bestätigen, Vor- und Nachname eintragen')
    fireEvent.click(screen.getByRole('checkbox', { name: /KSchG/ }))
    typeName('Erika', 'Beispiel')
    expect(hint()).toBeUndefined()
  })

  it('WHEN the page opens THEN it says what ordering does, with the total price directly above the button', async () => {
    await renderLoaded()
    const summary = screen.getByTestId('order-summary')
    expect(summary.textContent).toContain(
      'Sie beauftragen damit Musterwerkstatt GmbH, die oben aufgeführten Arbeiten am Fahrzeug W-12345 durchzuführen.',
    )
    expect(summary.textContent).toMatch(/Voraussichtlicher Gesamtpreis: €\s*120,00 inkl\. USt\./)
    expect(summary.nextElementSibling).toBe(screen.getByRole('button', { name: APPROVE_LABEL }))
    expect(screen.getByRole('button', { name: 'Nicht beauftragen' })).toBeTruthy()
  })

  it('WHEN the vehicle has no plate THEN the statement names make and model', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, vehicle: { ...VIEW.vehicle, plate: null } })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    expect((await screen.findByTestId('order-summary')).textContent).toContain('am Fahrzeug Testmarke Modell X durchzuführen.')
  })

  it('WHEN the customer was never in the shop THEN call-or-come-by text replaces the order button', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      seller: { ...VIEW.seller, phone: '+43 1 234567' },
      online_order_available: false,
    })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    const notice = await screen.findByTestId('remote-only-notice')
    expect(notice.textContent).toBe(
      'Möchten Sie das machen lassen? Dann rufen Sie uns an oder bringen Sie das Fahrzeug: +43 1 234567, Beispielgasse 1, 1010 Wien. Den Auftrag schließen wir bei der Übergabe ab.',
    )
    expect(screen.queryByRole('button', { name: APPROVE_LABEL })).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByTestId('order-summary')).toBeNull()
    expect(screen.getByRole('button', { name: 'Nicht beauftragen' })).toBeTruthy()
  })

  it('WHEN the server refuses the online order THEN the form gives way to the call-or-come-by text', async () => {
    await renderLoaded()
    asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(
      new publicApi.PublicEstimateApprovalError(409, 'ESTIMATE_ORDER_REMOTE_ONLY', 'x'),
    )
    tickAndName()
    fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))

    expect(await screen.findByTestId('remote-only-notice')).toBeTruthy()
    expect(screen.queryByRole('button', { name: APPROVE_LABEL })).toBeNull()
    expect(screen.getByRole('button', { name: 'Nicht beauftragen' })).toBeTruthy()
  })

  it('approves with the confirmations and the typed name, then shows the confirmation without refetching', async () => {
    await renderLoaded()
    asMock(publicApi.submitPublicEstimateDecision).mockResolvedValue({
      decision: 'APPROVED',
      decided_at: '2026-10-14T08:00:00.000Z',
    })

    tickAndName()
    fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))

    expect(await screen.findByText('Danke, Ihr Auftrag ist bei uns.')).toBeTruthy()
    expect(screen.getByText('Beauftragt')).toBeTruthy()
    expect(screen.getByText(/Elektronisch bestätigt am 14\.10\.2026, 10:00 Uhr/)).toBeTruthy()
    expect(asMock(publicApi.submitPublicEstimateDecision)).toHaveBeenCalledWith('tok-1', {
      decision: 'APPROVE',
      typed_full_name: 'Erika Beispiel',
      legal_blocks_accepted: true,
      b2c_declaration_accepted: true,
      legal_language: 'de',
    })
    expect(asMock(publicApi.fetchPublicEstimate)).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).not.toMatch(/digital signiert/i)
  })

  it.each([
    ['max@example.at', 1],
    [null, 0],
  ])('WHEN the order was placed with confirmation address %s THEN the mail sentence shows %i time(s)', async (email, count) => {
    asMock(publicApi.submitPublicEstimateDecision).mockResolvedValue({
      decision: 'APPROVED',
      decided_at: '2026-10-14T08:00:00.000Z',
      confirmation_email: email,
    })
    await renderLoaded()
    tickAndName()
    fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))

    await screen.findByText('Danke, Ihr Auftrag ist bei uns.')
    expect(screen.queryAllByText(/Eine Bestätigung haben wir an max@example\.at geschickt\./)).toHaveLength(count)
  })

  it('declines only after a second confirming click, and needs no confirmations', async () => {
    await renderLoaded()
    asMock(publicApi.submitPublicEstimateDecision).mockResolvedValue({
      decision: 'DECLINED',
      decided_at: '2026-10-14T08:00:00.000Z',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Nicht beauftragen' }))
    expect(asMock(publicApi.submitPublicEstimateDecision)).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ja, nicht beauftragen' }))

    expect(await screen.findByText('Nicht beauftragt')).toBeTruthy()
    expect(asMock(publicApi.submitPublicEstimateDecision)).toHaveBeenCalledWith('tok-1', {
      decision: 'DECLINE',
      legal_blocks_accepted: false,
      b2c_declaration_accepted: false,
      legal_language: 'de',
    })
  })

  it('shows the link message when the decision hits an expired or used link', async () => {
    await renderLoaded()
    asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(
      new publicApi.PublicEstimateApprovalError(410, 'ESTIMATE_APPROVAL_UNAVAILABLE', 'gone'),
    )

    tickAndName()
    fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))

    expect(await screen.findByText('Dieser Link ist abgelaufen oder wurde bereits verwendet.')).toBeTruthy()
  })

  describe('failed answer (AUT-3899)', () => {
    const APPROVED = { decision: 'APPROVED' as const, decided_at: '2026-10-14T08:00:00.000Z' }
    const NO_CONNECTION = 'Keine Verbindung. Ihre Antwort ist vielleicht schon angekommen. Bitte neu laden.'
    const KEPT = 'Ihre erste Antwort gilt und wurde nicht geändert.'
    const failure = (status: number, code: string | null = null) => new publicApi.PublicEstimateApprovalError(status, code, 'x')
    const approve = () => fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))

    it.each([
      ['the response is lost', failure(0)],
      ['the server answers 500', failure(500)],
      ['the response body breaks off', new TypeError('terminated')],
    ])('reads the link again and shows the stored decision when %s', async (_case, error) => {
      await renderLoaded()
      asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(error)
      asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, decision: APPROVED })

      tickAndName()
      approve()

      expect((await screen.findByTestId('recorded-decision')).textContent).toContain('beauftragt')
      expect(screen.queryByText(KEPT)).toBeNull()
      expect(screen.queryByRole('button', { name: APPROVE_LABEL })).toBeNull()
    })

    it('scrolls to and focuses the recovered decision, but not on a normal page load', async () => {
      const scrollIntoView = vi.fn()
      Element.prototype.scrollIntoView = scrollIntoView
      asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, decision: APPROVED })
      render(<PublicEstimateApprovalPage token='tok-1' />)
      await screen.findByTestId('recorded-decision')
      expect(scrollIntoView).not.toHaveBeenCalled()
      cleanup()

      await renderLoaded()
      asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(failure(0))
      asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, decision: APPROVED })
      tickAndName()
      approve()

      const banner = await screen.findByTestId('recorded-decision')
      await waitFor(() => expect(document.activeElement).toBe(banner))
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    })

    it('says the answer may have arrived when the server cannot be reached, then shows it on the next tap', async () => {
      await renderLoaded()
      asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(failure(0))
      asMock(publicApi.fetchPublicEstimate).mockRejectedValue(failure(0))

      tickAndName()
      approve()
      expect(await screen.findByText(NO_CONNECTION)).toBeTruthy()

      asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(failure(410, 'ESTIMATE_APPROVAL_UNAVAILABLE'))
      asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, decision: APPROVED })
      approve()

      expect((await screen.findByTestId('recorded-decision')).textContent).toContain('beauftragt')
      expect(screen.queryByText(/bereits verwendet/)).toBeNull()
    })

    it('keeps the first decision and explains it when the second tap answers differently', async () => {
      await renderLoaded()
      asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(failure(410, 'ESTIMATE_APPROVAL_UNAVAILABLE'))
      asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, decision: APPROVED })

      fireEvent.click(screen.getByRole('button', { name: 'Nicht beauftragen' }))
      fireEvent.click(screen.getByRole('button', { name: 'Ja, nicht beauftragen' }))

      expect((await screen.findByTestId('recorded-decision')).textContent).toContain('beauftragt')
      expect(screen.getByText(KEPT)).toBeTruthy()
    })

    it('keeps the form and says nothing was saved when the link holds no answer', async () => {
      await renderLoaded()
      asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(failure(0))

      tickAndName()
      approve()

      expect(
        await screen.findByText('Ihre Entscheidung konnte nicht gespeichert werden. Bitte versuchen Sie es später erneut.'),
      ).toBeTruthy()
      expect(screen.queryByTestId('recorded-decision')).toBeNull()
      expect(asMock(publicApi.fetchPublicEstimate)).toHaveBeenCalledTimes(2)
    })

    it('shows the link message when the link turns out to be ended on the second read', async () => {
      await renderLoaded()
      asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(failure(0))
      asMock(publicApi.fetchPublicEstimate).mockRejectedValue(failure(410, 'ESTIMATE_APPROVAL_EXPIRED'))

      tickAndName()
      approve()

      expect(
        await screen.findByText('Dieser Kostenvoranschlag ist abgelaufen. Bitte wenden Sie sich an die Werkstatt.'),
      ).toBeTruthy()
      expect(screen.queryByRole('button', { name: APPROVE_LABEL })).toBeNull()
    })
  })

  it('shows the recorded approval read-only, with positions and total, and no form', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      decision: { decision: 'APPROVED', decided_at: '2026-12-06T06:12:00.000Z' },
    })
    render(<PublicEstimateApprovalPage token='tok-1' />)

    const banner = await screen.findByTestId('recorded-decision')
    expect(banner.textContent).toContain('Sie haben die Arbeiten am')
    expect(banner.textContent).toContain('beauftragt')
    expect(banner.textContent).toContain('07:12')
    expect(screen.getByText('Bremsen prüfen')).toBeTruthy()
    expect(screen.getByText('Summe brutto')).toBeTruthy()
    expect(screen.queryByRole('button', { name: APPROVE_LABEL })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Nicht beauftragen' })).toBeNull()
    expect(screen.queryByTestId('legal-paragraphs')).toBeNull()
    expect(screen.queryByText(/Dieser Link ist abgelaufen/)).toBeNull()
  })

  it('shows the recorded decline read-only', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      decision: { decision: 'DECLINED', decided_at: '2026-12-06T06:12:00.000Z' },
    })
    render(<PublicEstimateApprovalPage token='tok-1' />)

    const banner = await screen.findByTestId('recorded-decision')
    expect(banner.textContent).toContain('nicht beauftragt')
    expect(screen.queryByRole('button', { name: APPROVE_LABEL })).toBeNull()
  })

  it.each([
    ['ESTIMATE_APPROVAL_EXPIRED', 'Dieser Kostenvoranschlag ist abgelaufen. Bitte wenden Sie sich an die Werkstatt.'],
    [
      'ESTIMATE_APPROVAL_SUPERSEDED',
      'Es gibt eine neuere Version dieses Kostenvoranschlags. Bitte nutzen Sie den Link in der neuen E-Mail.',
    ],
    [
      'ESTIMATE_ORDER_CLOSED',
      'Dieser Kostenvoranschlag ist nicht mehr gültig. Bitte wenden Sie sich an die Werkstatt.',
    ],
  ])('shows its own message for %s on load', async (code, message) => {
    asMock(publicApi.fetchPublicEstimate).mockRejectedValue(new publicApi.PublicEstimateApprovalError(410, code, 'gone'))
    render(<PublicEstimateApprovalPage token='tok-1' />)

    expect(await screen.findByText(message)).toBeTruthy()
    expect(screen.queryByText(/bereits verwendet/)).toBeNull()
  })

  it('replaces the form with the message when the order closed before the answer arrived (AUT-3873)', async () => {
    await renderLoaded()
    asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(
      new publicApi.PublicEstimateApprovalError(410, 'ESTIMATE_ORDER_CLOSED', 'x'),
    )

    tickAndName()
    fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))

    expect(
      await screen.findByText('Dieser Kostenvoranschlag ist nicht mehr gültig. Bitte wenden Sie sich an die Werkstatt.'),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: APPROVE_LABEL })).toBeNull()
  })

  it('keeps the form and shows a hint when the server rejects incomplete confirmations', async () => {
    await renderLoaded()
    asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(
      new publicApi.PublicEstimateApprovalError(422, 'ESTIMATE_APPROVAL_CONFIRMATION_INCOMPLETE', 'x'),
    )

    tickAndName()
    fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))

    await waitFor(() =>
      expect(screen.getByText('Bitte bestätigen Sie die Hinweise und geben Sie Vor- und Nachnamen an.')).toBeTruthy(),
    )
    expect(screen.getByRole('button', { name: APPROVE_LABEL })).toBeTruthy()
  })

  it('renders the frozen read-only tyre report above the estimate lines with token-bound photo URLs', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      tyre_report: {
        measured_at: '2026-10-10T07:30:00.000Z',
        country: 'AT',
        weight_class: 'UP_TO_3500_KG',
        weight_class_source: 'DEFAULT',
        source: 'CAPTURE',
        worst_status: 'RECOMMENDED',
        wheels: [
          {
            position: 'FL',
            tread_inner_mm: 4,
            tread_middle_mm: 3.5,
            tread_outer_mm: 4.5,
            brand: 'Example',
            model: 'Road',
            size: '205/55 R16',
            dot: '1220',
            season: 'SUMMER',
            construction: 'RADIAL',
            winter_marking: 'NONE',
            has_photo: true,
            evaluation: {
              version: 1,
              rulesVersion: 'AT_DE_2026_10',
              country: 'AT',
              evaluatedAt: '2026-10-10T07:30:00.000Z',
              weightClass: 'UP_TO_3500_KG',
              state: 'EVALUATED',
              status: 'RECOMMENDED',
              reasonCodes: ['TREAD_REPLACEMENT_RECOMMENDED'],
              minimumTreadMm: 3.5,
              thresholds: { legalMinimumMm: 1.6, recommendedBelowMm: 4, ordinaryMinimumMm: 1.6 },
              ageRecommendations: { conditionCheckFromMonths: 72, replacementFromMonths: 120 },
              dot: { format: 'MODERN', productionWeek: 12, productionYear: 2020, productionDate: '2020-03-16', ageMonths: 79, minimumAgeMonths: 79 },
            },
          },
        ],
      },
    })

    render(<PublicEstimateApprovalPage token='tok-1' />)

    const tyreHeading = await screen.findByRole('heading', { name: 'Reifengutachten' })
    const lineItems = screen.getByRole('list', { name: 'Positionen' })
    expect(tyreHeading.compareDocumentPosition(lineItems) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const photo = screen.getByRole('img', { name: 'Reifenfoto: Vorne links' }) as HTMLImageElement
    expect(photo.getAttribute('src')).toBe('/api/public/estimate-approvals/tok-1/tyre-photos/FL')
    expect(photo.getAttribute('referrerpolicy')).toBe('no-referrer')
  })
})

describe('fixed-price line on the public estimate (AUT-4352)', () => {
  it.each([
    ['50.00', 'Festpreis'],
    ['0.00', 'Kostenlos'],
  ])('WHEN a labor line has a fixed price of %s THEN it shows %s instead of hours', async (unitPrice, label) => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      lines: [{ ...VIEW.lines[0], quantity: '1', unit_price: unitPrice, is_fixed_price: true }],
    })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    expect(await screen.findByText(new RegExp(`\\(${label}\\)`))).toBeInTheDocument()
  })
})

describe('line given away on the public estimate (AUT-4775)', () => {
  it('WHEN a line is free THEN it shows "kostenlos" instead of an amount', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      lines: [{ ...VIEW.lines[0], unit_price: '0.00', net: '0.00', tax: '0.00', gross: '0.00', is_free_of_charge: true }],
    })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    expect(await screen.findByText('kostenlos')).toBeInTheDocument()
  })
})

const SPLIT_VIEW: PublicEstimateView = {
  ...VIEW,
  tasks: [
    { key: '1', title: 'Bremsen erneuern', mandatory: false },
    { key: '2', title: 'Ölwechsel', mandatory: false },
    { key: '3', title: 'Sicherheitscheck', mandatory: true },
  ],
  lines: [
    { ...VIEW.lines[0], task_key: '1' },
    { ...VIEW.lines[0], task_key: '2', item_no: 'A2', description: 'Motoröl' },
    { ...VIEW.lines[0], task_key: '3', item_no: 'A3', description: 'Lichttest' },
  ],
  totals: { total_net: '300.00', total_tax: '60.00', total_gross: '360.00', tax_breakdown: [] },
}

async function renderSplit(view: PublicEstimateView = SPLIT_VIEW) {
  asMock(publicApi.fetchPublicEstimate).mockResolvedValue(view)
  render(<PublicEstimateApprovalPage token='tok-1' />)
  await screen.findByRole('heading', { name: /Kostenvoranschlag KV-2026-0001/ })
}

const taskBox = (name: RegExp) => screen.getByRole('checkbox', { name })

describe('PublicEstimateApprovalPage task selection (AUT-3886)', () => {
  it('shows the server total without a declined task and sends the choice', async () => {
    asMock(publicApi.quotePublicEstimateSelection).mockResolvedValue({
      lines: SPLIT_VIEW.lines,
      totals: { total_net: '200.00', total_tax: '40.00', total_gross: '240.00', tax_breakdown: [] },
    })
    asMock(publicApi.submitPublicEstimateDecision).mockResolvedValue({ decision: 'APPROVED', decided_at: '2026-10-11T08:00:00.000Z' })
    await renderSplit()
    expect(taskBox(/Sicherheitscheck/)).toHaveProperty('disabled', true)

    fireEvent.click(taskBox(/Ölwechsel/))
    await screen.findAllByText(/240,00/)
    expect(publicApi.quotePublicEstimateSelection).toHaveBeenCalledWith('tok-1', ['2'])
    tickAndName()
    fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))

    await screen.findByText('Nicht ausgeführt: Ölwechsel')
    expect(screen.getByTestId('approved-next-steps').textContent).toMatch(/Betrag:.*240,00/)
    expect(asMock(publicApi.submitPublicEstimateDecision).mock.calls[0][1]).toMatchObject({ declined_task_keys: ['2'] })
  })

  it('offers no task choice when the estimate cannot be ordered online', async () => {
    await renderSplit({ ...SPLIT_VIEW, online_order_available: false })
    expect(screen.getByTestId('remote-only-notice')).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: /Ölwechsel/ })).toBeNull()
  })

  it('asks for a task when none is left and keeps accept disabled', async () => {
    asMock(publicApi.quotePublicEstimateSelection).mockResolvedValue({ lines: VIEW.lines, totals: VIEW.totals })
    await renderSplit({ ...SPLIT_VIEW, tasks: SPLIT_VIEW.tasks!.slice(0, 2), lines: SPLIT_VIEW.lines.slice(0, 2) })
    tickAndName()
    fireEvent.click(taskBox(/Bremsen/))
    fireEvent.click(taskBox(/Ölwechsel/))
    expect(screen.getByTestId('approval-missing').textContent).toContain('Arbeit auswählen')
    expect(screen.getByRole('button', { name: APPROVE_LABEL })).toHaveProperty('disabled', true)
  })

  it('unticks nothing and shows why when the quote fails', async () => {
    asMock(publicApi.quotePublicEstimateSelection).mockRejectedValue(
      new publicApi.PublicEstimateApprovalError(429, 'ESTIMATE_APPROVAL_RATE_LIMITED', ''),
    )
    await renderSplit()
    fireEvent.click(taskBox(/Ölwechsel/))
    expect(await screen.findByText(/Zu viele Anfragen/)).toBeTruthy()
    expect(taskBox(/Ölwechsel/).getAttribute('aria-checked')).toBe('true')
  })

  it('goes back to the last priced choice when a later quote fails while one is still open', async () => {
    asMock(publicApi.quotePublicEstimateSelection)
      .mockReturnValueOnce(new Promise(() => {}))
      .mockRejectedValueOnce(new publicApi.PublicEstimateApprovalError(429, null, ''))
    await renderSplit()
    fireEvent.click(taskBox(/Bremsen/))
    fireEvent.click(taskBox(/Ölwechsel/))
    await screen.findByText(/Zu viele Anfragen/)
    expect(taskBox(/Bremsen/).getAttribute('aria-checked')).toBe('true')
    expect(taskBox(/Ölwechsel/).getAttribute('aria-checked')).toBe('true')
    expect(screen.getAllByText(/360,00/).length).toBeGreaterThan(0)
  })

  it('shows the recorded choice and its amounts after a lost response, not the local ticks', async () => {
    asMock(publicApi.quotePublicEstimateSelection).mockResolvedValue({
      lines: SPLIT_VIEW.lines,
      totals: { total_net: '200.00', total_tax: '40.00', total_gross: '240.00', tax_breakdown: [] },
    })
    asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(new publicApi.PublicEstimateApprovalError(0, null, ''))
    await renderSplit()
    fireEvent.click(taskBox(/Ölwechsel/))
    await screen.findAllByText(/240,00/)
    // Someone else answered with the whole estimate.
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...SPLIT_VIEW,
      decision: { decision: 'APPROVED', decided_at: '2026-10-11T08:00:00.000Z' },
      declined_task_keys: [],
    })
    tickAndName()
    fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))

    await screen.findByTestId('recorded-decision')
    expect(screen.getAllByText(/360,00/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/240,00/)).toBeNull()
  })

  it('keeps the form when work on a declined task has started', async () => {
    asMock(publicApi.submitPublicEstimateDecision).mockRejectedValue(
      new publicApi.PublicEstimateApprovalError(409, 'ESTIMATE_TASK_ALREADY_STARTED', ''),
    )
    await renderSplit()
    tickAndName()
    fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))
    expect(await screen.findByText(/wird schon gearbeitet/)).toBeTruthy()
    expect(screen.getByRole('button', { name: APPROVE_LABEL })).toHaveProperty('disabled', false)
    expect(publicApi.submitPublicEstimateDecision).toHaveBeenCalledTimes(1)
  })
})

describe('PublicEstimateApprovalPage discounts (AUT-3889)', () => {
  it('WHEN a line has a discount THEN percent and amount are shown under it', async () => {
    await ensureNamespaceLoaded('workshop')
    await i18n.changeLanguage('de')
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({
      ...VIEW,
      lines: [
        { ...VIEW.lines[0]!, discount_percent: '10.00', discount_amount: '32.39' },
        { ...VIEW.lines[0]!, item_no: 'A2', discount_amount: '5.00' },
      ],
    })

    render(<PublicEstimateApprovalPage token='tok-1' />)

    expect(await screen.findByText(/^Rabatt 10 % −€\s32,39$/)).toBeInTheDocument()
    expect(screen.getByText(/^Rabatt −€\s5,00$/)).toBeInTheDocument()
  })
})

describe('PublicEstimateApprovalPage in the customer language (AUT-3884)', () => {
  const ENGLISH_VIEW: PublicEstimateView = {
    ...VIEW,
    document: { ...VIEW.document, language: 'en' },
    legal_en: { text_version: 'en-v1', text_sha256: 'def', paragraphs: ['This cost estimate is non-binding.'] },
  }

  afterEach(async () => {
    cleanup()
    await changeUiLanguage('de')
  })

  async function renderEnglish(view = ENGLISH_VIEW) {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue(view)
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByRole('heading', { name: /Estimate KV-2026-0001/ })
  }

  it('starts in English with the translation and keeps the German original one tap away', async () => {
    await renderEnglish()

    expect(document.documentElement.lang).toBe('en')
    expect(screen.getByRole('button', { name: 'Order with obligation to pay' })).toBeTruthy()
    expect(screen.getByText('This cost estimate is non-binding.').closest('[lang]')?.getAttribute('lang')).toBe('en')
    fireEvent.click(screen.getByText('German original (this version applies)'))
    expect(screen.getByText('Dieser Kostenvoranschlag ist unverbindlich.').closest('[lang]')?.getAttribute('lang')).toBe('de')
  })

  it('switching DE and EN keeps both ticks and the typed name', async () => {
    await renderEnglish()
    fireEvent.click(screen.getByRole('checkbox', { name: 'I have read the notices above.' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /non-binding consumer declaration/ }))
    fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Erika' } })

    fireEvent.click(screen.getByRole('button', { name: 'DE' }))

    const approve = await screen.findByRole('button', { name: APPROVE_LABEL })
    expect((approve as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByLabelText('Vorname *') as HTMLInputElement).value).toBe('Erika')
    expect(screen.queryByText('This cost estimate is non-binding.')).toBeNull()
  })

  it('sends the language version the customer saw and writes the month out', async () => {
    asMock(publicApi.submitPublicEstimateDecision).mockResolvedValue({ decision: 'APPROVED', decided_at: '2027-01-03T17:00:00.000Z' })
    await renderEnglish()
    fireEvent.click(screen.getByRole('checkbox', { name: 'I have read the notices above.' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /non-binding consumer declaration/ }))
    fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Erika' } })
    fireEvent.click(screen.getByRole('button', { name: 'Order with obligation to pay' }))

    expect(await screen.findByText('Electronically confirmed on 3 January 2027, 18:00')).toBeTruthy()
    expect(asMock(publicApi.submitPublicEstimateDecision)).toHaveBeenCalledWith(
      'tok-1',
      expect.objectContaining({ legal_language: 'en' }),
    )
  })

  it('an estimate sent without a translation stays readable in German and says so', async () => {
    await renderEnglish({ ...ENGLISH_VIEW, legal_en: null })

    expect(screen.getByText(/No approved English translation/)).toBeTruthy()
    expect(screen.getByText('Dieser Kostenvoranschlag ist unverbindlich.')).toBeTruthy()
    expect(screen.queryByText('German original (this version applies)')).toBeNull()
  })

  it('a dead link shows its error in the browser language and follows the switch', async () => {
    asMock(publicApi.fetchPublicEstimate).mockRejectedValue(
      new publicApi.PublicEstimateApprovalError(410, 'ESTIMATE_APPROVAL_EXPIRED', ''),
    )
    render(<PublicEstimateApprovalPage token='tok-1' errorLanguage={preferredPageLanguage('en-GB')} />)

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('This estimate has expired. Please contact the workshop.'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'DE' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Dieser Kostenvoranschlag ist abgelaufen. Bitte wenden Sie sich an die Werkstatt.',
      ),
    )
  })
})

describe('PublicEstimateApprovalPage next steps after approval (AUT-3882)', () => {
  const APPROVED = { decision: 'APPROVED' as const, decided_at: '2026-10-11T09:00:00.000Z' }
  const WITH_PHONE: PublicEstimateView = { ...VIEW, seller: { ...VIEW.seller, phone: '+43 1 234 5678' } }

  async function approve(view: PublicEstimateView) {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue(view)
    asMock(publicApi.submitPublicEstimateDecision).mockResolvedValue(APPROVED)
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByRole('button', { name: APPROVE_LABEL })
    tickAndName()
    fireEvent.click(screen.getByRole('button', { name: APPROVE_LABEL }))
    await screen.findByTestId('approved-next-steps')
  }

  it('shows the next step, the amount, the phone number and the PDF button', async () => {
    await approve(WITH_PHONE)
    expect(screen.getByText('Wir melden uns wegen des Termins.')).toBeTruthy()
    expect(screen.getByTestId('approved-next-steps').textContent).toMatch(/Betrag:.*120,00/)
    expect(screen.getByRole('link', { name: 'Anrufen: +43 1 234 5678' }).getAttribute('href')).toBe('tel:+4312345678')
    expect(screen.getByRole('button', { name: 'PDF speichern' })).toBeTruthy()
  })

  it('leaves out the phone link when the workshop has no number', async () => {
    await approve(VIEW)
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('downloads the PDF with the estimate number as its name', async () => {
    asMock(publicApi.fetchPublicEstimatePdf).mockResolvedValue(new Blob(['%PDF']))
    URL.createObjectURL = vi.fn().mockReturnValue('blob:pdf')
    URL.revokeObjectURL = vi.fn()
    const names: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download)
    })
    await approve(VIEW)
    fireEvent.click(screen.getByRole('button', { name: 'PDF speichern' }))
    await waitFor(() => expect(names).toEqual(['KV-2026-0001-v2.pdf']))
    expect(asMock(publicApi.fetchPublicEstimatePdf)).toHaveBeenCalledWith('tok-1')
    click.mockRestore()
  })

  it('says so when the PDF is not available', async () => {
    asMock(publicApi.fetchPublicEstimatePdf).mockRejectedValue(new Error('404'))
    await approve(VIEW)
    fireEvent.click(screen.getByRole('button', { name: 'PDF speichern' }))
    expect((await screen.findByRole('alert')).textContent).toContain('PDF derzeit nicht verfügbar')
  })

  it('shows the same block when the link is opened again after approval, and none after a decline', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, decision: APPROVED })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByTestId('approved-next-steps')
    cleanup()
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, decision: { ...APPROVED, decision: 'DECLINED' } })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByTestId('recorded-decision')
    expect(screen.queryByTestId('approved-next-steps')).toBeNull()
  })
})

describe('PublicEstimateApprovalPage contact, question and decline reason (AUT-3887)', () => {
  it('offers a call link with the dialable number', async () => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, workshop_phone: '+43 (0)1 234 56' })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    const link = await screen.findByRole('link', { name: 'Werkstatt anrufen: +43 (0)1 234 56' })
    expect(link.getAttribute('href')).toBe('tel:+43123456')
  })

  it.each([null, 'auf Anfrage'])('shows no call button for the phone %s', async (phone) => {
    asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, workshop_phone: phone })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByRole('heading', { name: /Kostenvoranschlag KV-2026-0001/ })
    expect(screen.queryByRole('link', { name: /Werkstatt anrufen/ })).toBeNull()
  })

  it('offers the call on the page of an expired link', async () => {
    asMock(publicApi.fetchPublicEstimate).mockRejectedValue(
      new publicApi.PublicEstimateApprovalError(410, 'ESTIMATE_APPROVAL_EXPIRED', ''),
    )
    asMock(publicApi.fetchPublicEstimateContact).mockResolvedValue({ phone: '01 234' })
    render(<PublicEstimateApprovalPage token='tok-1' />)
    const link = await screen.findByRole('link', { name: 'Werkstatt anrufen: 01 234' })
    expect(link.getAttribute('href')).toBe('tel:01234')
  })

  it('keeps the error page without a button when the contact cannot be read', async () => {
    asMock(publicApi.fetchPublicEstimate).mockRejectedValue(new publicApi.PublicEstimateApprovalError(404, null, ''))
    asMock(publicApi.fetchPublicEstimateContact).mockRejectedValue(new publicApi.PublicEstimateApprovalError(404, null, ''))
    render(<PublicEstimateApprovalPage token='tok-1' />)
    await screen.findByRole('alert')
    await waitFor(() => expect(publicApi.fetchPublicEstimateContact).toHaveBeenCalled())
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('sends a question and keeps the decision form open', async () => {
    asMock(publicApi.askPublicEstimateQuestion).mockResolvedValue(undefined)
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Frage stellen' }))
    const send = screen.getByRole('button', { name: 'Frage senden' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    expect(screen.getByText('Bitte schreiben Sie Ihre Frage.')).toBeTruthy()
    const field = screen.getByLabelText('Ihre Frage *') as HTMLTextAreaElement
    expect(field.maxLength).toBe(400)
    fireEvent.change(field, { target: { value: '  Kann das warten?  ' } })
    fireEvent.click(send)
    await screen.findByText('Frage gesendet. Die Werkstatt meldet sich.')
    expect(publicApi.askPublicEstimateQuestion).toHaveBeenCalledWith('tok-1', 'Kann das warten?')
    expect(screen.getByRole('button', { name: APPROVE_LABEL })).toBeTruthy()
    expect(publicApi.submitPublicEstimateDecision).not.toHaveBeenCalled()
  })

  it('shows the translated error when the question is refused', async () => {
    asMock(publicApi.askPublicEstimateQuestion).mockRejectedValue(
      new publicApi.PublicEstimateApprovalError(429, 'ESTIMATE_QUESTION_LIMIT_REACHED', ''),
    )
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Frage stellen' }))
    fireEvent.change(screen.getByLabelText('Ihre Frage *'), { target: { value: 'Noch eine' } })
    fireEvent.click(screen.getByRole('button', { name: 'Frage senden' }))
    await screen.findByText('Schon viele Fragen gestellt. Bitte rufen Sie die Werkstatt an.')
  })

  it('declines with the chosen reason and comment', async () => {
    asMock(publicApi.submitPublicEstimateDecision).mockResolvedValue({ decision: 'DECLINED', decided_at: '2026-10-11T08:00:00.000Z' })
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Nicht beauftragen' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Zu teuer' }))
    fireEvent.change(screen.getByLabelText('Anmerkung (freiwillig)'), { target: { value: ' <b>zu viel</b> ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ja, nicht beauftragen' }))
    await waitFor(() =>
      expect(publicApi.submitPublicEstimateDecision).toHaveBeenCalledWith('tok-1', {
        decision: 'DECLINE',
        legal_blocks_accepted: false,
        b2c_declaration_accepted: false,
        legal_language: 'de',
        decline_reason: 'TOO_EXPENSIVE',
        decline_comment: '<b>zu viel</b>',
      }),
    )
  })

  it('declines without a reason; a second tap clears the choice', async () => {
    asMock(publicApi.submitPublicEstimateDecision).mockResolvedValue({ decision: 'DECLINED', decided_at: '2026-10-11T08:00:00.000Z' })
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Nicht beauftragen' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Später' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Später' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ja, nicht beauftragen' }))
    await waitFor(() =>
      expect(publicApi.submitPublicEstimateDecision).toHaveBeenCalledWith('tok-1', {
        decision: 'DECLINE',
        legal_blocks_accepted: false,
        b2c_declaration_accepted: false,
        legal_language: 'de',
      }),
    )
  })

  it('shows the new texts in English', async () => {
    await i18n.changeLanguage('en')
    await ensureNamespaceLoaded('workshop')
    try {
      asMock(publicApi.fetchPublicEstimate).mockResolvedValue({ ...VIEW, workshop_phone: '01 234' })
      render(<PublicEstimateApprovalPage token='tok-1' />)
      const call = await screen.findByRole('link', { name: 'Call the workshop: 01 234' })
      expect(call.getAttribute('href')).toBe('tel:01234')
      expect(screen.getByRole('button', { name: 'Ask a question' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Do not order' }))
      expect(screen.getByRole('radio', { name: 'Too expensive' })).toBeTruthy()
    } finally {
      await i18n.changeLanguage('de')
    }
  })
})
