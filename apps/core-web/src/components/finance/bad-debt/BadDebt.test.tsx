import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import { toAccess, type Access } from '@/access/access'
import { ROLE_PERMISSIONS } from '@/access/role-permissions'
import { fetchWithAuth } from '@/api/client'
import type { SettlementResponse } from '@/api/useInvoiceSettlement'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { i18n } from '@/lib/i18n'
import { todayInputValue } from '@/lib/date-utils'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderInvoicePayments } from '@/test/invoice-payments-on-page'
import deFinance from '../../../../../../locales/de/finance.json'
import enFinance from '../../../../../../locales/en/finance.json'

const t = deFinance.badDebt
let currentAccess: Access = accessForRole('OWNER')

vi.mock('@/api/client', async (original) => ({ ...(await original<object>()), fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => currentAccess }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { bankReconciliationEnabled: false } }) }))

/** Everything an owner may, except writing off. */
const withoutWriteOff = () =>
  toAccess({
    permissions: ROLE_PERMISSIONS.OWNER.filter((permission) => permission !== 'invoice.bad_debt.write'),
    uiProfile: 'STANDARD',
    permissionsVersion: 'test-no-write-off',
  })

registerGermanUiForTests()

afterEach(() => {
  currentAccess = accessForRole('OWNER')
  cleanup()
  vi.clearAllMocks()
})

const isoDay = (daysFromToday: number) => {
  const day = new Date(`${todayInputValue()}T12:00:00Z`)
  day.setUTCDate(day.getUTCDate() + daysFromToday)
  return day.toISOString().slice(0, 10)
}
const typedDay = (iso: string) => iso.split('-').reverse().join('.')

const settlementOf = (over: Partial<SettlementResponse> = {}): SettlementResponse => ({
  invoiceId: 'inv-1', invoiceStatus: 'ISSUED', payment: null, bankPayments: [], outstanding: '1200.00', rksvMode: 'OFF', badDebtPossible: true, ...over,
})

type Posted = { url: string; body: BodyInit | null | undefined }

/** The API of one invoice: settlement, preview (a fifth of the amount is VAT) and the booking requests. */
function answer(settlement: SettlementResponse, preview: { country?: 'AT' | 'DE'; closedThrough?: string | null; marginScheme?: boolean; feeMaximum?: string } = {}) {
  const posted: Posted[] = []
  vi.mocked(fetchWithAuth).mockImplementation(async (path, init) => {
    const url = String(path)
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
    if (init?.method === 'POST') {
      posted.push({ url, body: init.body })
      return reply(settlement)
    }
    if (url.includes('/bad-debts/preview')) {
      const amount = new URL(url, 'http://x').searchParams.get('amount')
      return reply({
        maxAmount: '1200.00', feeMaximum: preview.feeMaximum ?? '20.00', country: preview.country ?? 'AT', invoiceDate: isoDay(-100),
        closedThrough: preview.closedThrough ?? null, marginScheme: preview.marginScheme ?? false,
        ...(amount ? { net: ((Number(amount) * 5) / 6).toFixed(2), tax: (Number(amount) / 6).toFixed(2) } : {}),
      })
    }
    return reply(url.endsWith('/settlement') ? settlement : {})
  })
  return posted
}

/** Answers the matching requests with a conflict, all others as `answer` set them up. */
function refuse(matches: (url: string, method: string) => boolean) {
  const answered = vi.mocked(fetchWithAuth).getMockImplementation()!
  vi.mocked(fetchWithAuth).mockImplementation(async (path, init) =>
    matches(String(path), init?.method ?? 'GET') ? new Response('{}', { status: 409 }) : answered(path, init),
  )
}

async function openDialog(name = t.action) {
  fireEvent.click(await screen.findByRole('button', { name }))
  return screen.findByRole('dialog')
}

const field = (dialog: HTMLElement, label: string) =>
  within(dialog).getByLabelText((name) => name.startsWith(label), { selector: 'input, select' })
const change = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } })
const reasonLine = (dialog: HTMLElement) => within(dialog).queryByTestId('disabled-reason')?.textContent
const pdf = () => new File(['%PDF'], 'urteil.pdf', { type: 'application/pdf' })

async function fill(dialog: HTMLElement, date = isoDay(-10)) {
  change(field(dialog, t.reason), 'INSOLVENCY')
  change(field(dialog, t.date), typedDay(date))
  fireEvent.change(field(dialog, 'Nachweis'), { target: { files: [pdf()] } })
  await within(dialog).findByTestId('bad-debt-preview')
}

describe('write-off dialog (AUT-4237)', () => {
  it('names each missing or wrong field under the disabled button', async () => {
    answer(settlementOf())
    renderInvoicePayments()
    const dialog = await openDialog()
    const submit = within(dialog).getByRole('button', { name: t.submit })
    expect(submit).toBeDisabled()
    expect(reasonLine(dialog)).toBe(t.disabled.reason)
    await waitFor(() => expect(field(dialog, t.amount)).toHaveValue('1200,00'))
    change(field(dialog, t.reason), 'OWN_WAIVER')
    expect(reasonLine(dialog)).toBe(t.disabled.date)
    change(field(dialog, t.date), typedDay(isoDay(-101)))
    expect(reasonLine(dialog)).not.toBe(t.disabled.amount)
    change(field(dialog, t.date), typedDay(isoDay(-10)))
    change(field(dialog, t.amount), '1200,01')
    expect(reasonLine(dialog)).toBe(t.disabled.amountTooHigh)
    change(field(dialog, t.amount), '1200')
    expect(reasonLine(dialog)).toBe(t.disabled.file)
    fireEvent.change(field(dialog, 'Nachweis'), { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } })
    expect(reasonLine(dialog)).toBe(t.disabled.fileType)
    fireEvent.change(field(dialog, 'Nachweis'), { target: { files: [pdf()] } })
    await waitFor(() => expect(submit).toBeEnabled())
    expect(reasonLine(dialog)).toBeUndefined()
  })

  it('shows the server split of 1200 as 1000 loss and 200 VAT, follows a partial amount and sends it once', async () => {
    const posted = answer(settlementOf())
    renderInvoicePayments()
    const dialog = await openDialog()
    await fill(dialog)
    const figures = () => within(dialog).getByTestId('bad-debt-preview')
    expect(figures()).toHaveTextContent(/1\.000,00.*200,00/)
    change(field(dialog, t.amount), '600')
    await waitFor(() => expect(figures()).toHaveTextContent(/500,00.*100,00/))
    expect(figures()).not.toHaveTextContent('1.000,00')
    change(field(dialog, t.amount), '1200')
    // Back to the first amount: never the split of the amount typed before.
    expect(dialog).not.toHaveTextContent('500,00')
    await waitFor(() => expect(figures()).toHaveTextContent(/1\.000,00.*200,00/))
    change(field(dialog, t.amount), '600')
    change(field(dialog, t.fee), '15')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: t.submit })).toBeEnabled())
    fireEvent.click(within(dialog).getByRole('button', { name: t.submit }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(posted).toHaveLength(1)
    expect(posted[0].url).toBe('/api/invoices/inv-1/bad-debts')
    const form = posted[0].body as FormData
    expect(Object.fromEntries([...form.entries()].filter(([key]) => key !== 'file' && key !== 'requestId'))).toEqual({
      reason: 'INSOLVENCY', uncollectibleOn: isoDay(-10), amount: '600.00', feeAmount: '15.00',
    })
    expect(form.get('requestId')).toMatch(/^[0-9a-f-]{14}4/)
    expect((form.get('file') as File).name).toBe('urteil.pdf')
  })

  it('prefills the open dunning fees and blocks a higher amount', async () => {
    answer(settlementOf(), { feeMaximum: '15.50' })
    renderInvoicePayments()
    const dialog = await openDialog()
    await fill(dialog)
    expect(field(dialog, t.fee)).toHaveValue('15,50')
    expect(dialog).toHaveTextContent(/Höchstens €\s*15,50/)
    change(field(dialog, t.fee), '15,51')
    expect(reasonLine(dialog)).toBe(t.disabled.feeTooHigh)
    expect(within(dialog).getByRole('button', { name: t.submit })).toBeDisabled()
    change(field(dialog, t.fee), '')
    expect(reasonLine(dialog)).toBeUndefined()
  })

  it('takes no dunning fee where none is open', async () => {
    answer(settlementOf(), { feeMaximum: '0.00' })
    renderInvoicePayments()
    const dialog = await openDialog()
    await fill(dialog)
    expect(field(dialog, t.fee)).toHaveValue('')
    change(field(dialog, t.fee), '1')
    expect(reasonLine(dialog)).toBe(t.disabled.feeTooHigh)
  })

  it('keeps the dialog open and shows why the write-off was refused', async () => {
    answer(settlementOf())
    refuse((url, method) => method === 'POST' && url.endsWith('/bad-debts'))
    renderInvoicePayments()
    const dialog = await openDialog()
    await fill(dialog)
    fireEvent.click(within(dialog).getByRole('button', { name: t.submit }))
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('repeats a send whose reply was lost with the same values, although nothing is open by then', async () => {
    const posted = answer(settlementOf())
    const answered = vi.mocked(fetchWithAuth).getMockImplementation()!
    let lost = false
    vi.mocked(fetchWithAuth).mockImplementation(async (path, init) => {
      const response = await answered(path, init)
      if (init?.method === 'POST' && !lost) {
        lost = true
        throw new TypeError('Failed to fetch')
      }
      // The write-off arrived: from now on nothing is left to write off.
      return lost && String(path).includes('/preview')
        ? new Response(JSON.stringify({ ...(await response.json()), maxAmount: '0.00', feeMaximum: '0.00', net: undefined, tax: undefined }))
        : response
    })
    renderInvoicePayments()
    const dialog = await openDialog()
    await fill(dialog)
    const submit = within(dialog).getByRole('button', { name: t.submit })
    await waitFor(() => expect(submit).toBeEnabled())
    fireEvent.click(submit)
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(dialog).toHaveTextContent(/Höchstens €\s*0,00/))
    expect(field(dialog, t.amount)).toHaveValue('1200,00')
    expect(field(dialog, t.fee)).toHaveValue('20,00')
    // A changed value is a new request and is checked against the new limits.
    change(field(dialog, t.amount), '1100')
    expect(reasonLine(dialog)).toBe(t.disabled.amountTooHigh)
    change(field(dialog, t.amount), '1200,00')
    expect(submit).toBeEnabled()
    fireEvent.click(submit)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const [first, second] = posted.map(({ body }) => Object.fromEntries((body as FormData).entries()))
    expect(second).toEqual(first)
    expect(second).toMatchObject({ amount: '1200.00', feeAmount: '20.00' })
  })

  it('warns for a date in a closed month and names the margin scheme', async () => {
    answer(settlementOf(), { closedThrough: isoDay(-30), marginScheme: true })
    renderInvoicePayments()
    const dialog = await openDialog()
    expect(await within(dialog).findByText(t.marginScheme)).toBeInTheDocument()
    change(field(dialog, t.date), typedDay(isoDay(-10)))
    expect(within(dialog).queryByText(t.closedMonth)).not.toBeInTheDocument()
    change(field(dialog, t.date), typedDay(isoDay(-30)))
    expect(within(dialog).getByText(t.closedMonth)).toBeInTheDocument()
  })

  it('shows the load error of the preview with a retry', async () => {
    answer(settlementOf())
    const answered = vi.mocked(fetchWithAuth).getMockImplementation()!
    vi.mocked(fetchWithAuth).mockImplementation(async (path, init) =>
      String(path).includes('/preview') ? new Response('{}', { status: 500 }) : answered(path, init),
    )
    renderInvoicePayments()
    const dialog = await openDialog()
    expect(await within(dialog).findByRole('alert', {}, { timeout: 5_000 })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: deFinance.settlement.payments.retry })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: t.submit })).toBeDisabled()
  })

  it.each([['AT', t.hint.AT], ['DE', t.hint.DE]] as const)('explains the rule of %s in the info hint', async (country, hint) => {
    answer(settlementOf(), { country })
    renderInvoicePayments()
    const dialog = await openDialog()
    fireEvent.click(await within(dialog).findByRole('button', { name: t.hintLabel }))
    expect((await screen.findAllByText(hint)).length).toBeGreaterThan(0)
  })

  it('speaks English too', async () => {
    i18n.addResourceBundle('en', 'finance', enFinance, true, true)
    await i18n.changeLanguage('en')
    answer(settlementOf())
    renderInvoicePayments()
    const dialog = await openDialog(enFinance.badDebt.action)
    expect(within(dialog).getByRole('heading', { name: enFinance.badDebt.title })).toBeInTheDocument()
    expect(reasonLine(dialog)).toBe(enFinance.badDebt.disabled.reason)
  })

  it.each([
    ['a member without the permission', () => { currentAccess = withoutWriteOff() }, settlementOf()],
    ['nothing open', () => {}, settlementOf({ outstanding: '0.00' })],
    ['a down-payment invoice', () => {}, settlementOf({ badDebtPossible: false })],
  ])('offers no write-off for %s', async (_case, arrange, settlement) => {
    arrange()
    answer(settlement)
    renderInvoicePayments()
    // The card stands as soon as the settlement is read: the transfer or nothing is offered by then.
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('button', { name: t.action })).not.toBeInTheDocument()
  })
})

const writeOff = {
  id: 'w1', reason: 'INSOLVENCY', amount: '1200.00', net: '1000.00', tax: '200.00', feeAmount: '10.00',
  uncollectibleOn: isoDay(-20), bookedOn: isoDay(-5), reversedOn: null, createdByName: 'Anna Berger', evidenceFileName: 'urteil.pdf',
} as const
const recovery = {
  ...writeOff, id: 'r1', reason: 'RECOVERY', amount: '120.00', net: '100.00', tax: '20.00', feeAmount: null, uncollectibleOn: null, evidenceFileName: null,
} as const
const written = (over: Partial<SettlementResponse> = {}) => settlementOf({ outstanding: '0.00', badDebtOpen: '1080.00', badDebts: [writeOff, recovery], ...over })

describe('write-off history and counter booking (AUT-4237)', () => {
  it('lists the write-off with loss, VAT, fees and author and the money received on it', async () => {
    answer(written())
    renderInvoicePayments()
    const [entry, paid] = await screen.findAllByTestId('bad-debt-entry')
    expect(entry).toHaveTextContent(t.reasons.INSOLVENCY)
    expect(entry).toHaveTextContent(/Verlust €\s*1\.000,00 · USt €\s*200,00/)
    expect(entry).toHaveTextContent('ohne USt')
    expect(entry).toHaveTextContent('Anna Berger')
    expect(within(entry).getByRole('button', { name: t.evidenceDownload })).toBeInTheDocument()
    expect(paid).toHaveTextContent(t.history.recovery)
    expect(within(paid).queryByRole('button', { name: t.reverseAction })).not.toBeInTheDocument()
  })

  it('books the counter entry of a standing write-off', async () => {
    const posted = answer(written({ badDebts: [writeOff] }))
    renderInvoicePayments()
    const button = await screen.findByRole('button', { name: t.reverseAction })
    expect(button).toHaveAttribute('data-action-id', ENTITY_ACTION_IDS.invoiceReverseBadDebt)
    fireEvent.click(button)
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: t.reverseSubmit }))
    await waitFor(() => expect(posted.map(({ url }) => url)).toEqual(['/api/invoices/inv-1/bad-debts/w1/reverse']))
    expect(posted[0].body).toBe('{}')
  })

  it('keeps the counter entry dialog open when it is refused', async () => {
    answer(written({ badDebts: [writeOff] }))
    refuse((url, method) => method === 'POST' && url.endsWith('/reverse'))
    renderInvoicePayments()
    const dialog = await openDialog(t.reverseAction)
    fireEvent.click(within(dialog).getByRole('button', { name: t.reverseSubmit }))
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it.each([
    ['names the earlier VAT month', '2026-03-15', true],
    ['stays quiet in the same month', todayInputValue(), false],
  ])('%s of the write-off in the counter entry', async (_case, uncollectibleOn, warns) => {
    answer(written({ badDebts: [{ ...writeOff, uncollectibleOn }] }))
    renderInvoicePayments()
    const dialog = await openDialog(t.reverseAction)
    const warning = t.reversalVatMonth.replace('{{month}}', `${uncollectibleOn.slice(5, 7)}/${uncollectibleOn.slice(0, 4)}`)
    expect(within(dialog).queryByText(warning) !== null).toBe(warns)
  })

  it('shows a toast when the evidence cannot be loaded', async () => {
    const failed = vi.spyOn(toast, 'error')
    answer(written({ badDebts: [writeOff] }))
    refuse((url) => url.endsWith('/evidence'))
    renderInvoicePayments()
    fireEvent.click(await screen.findByRole('button', { name: t.evidenceDownload }))
    await waitFor(() => expect(failed).toHaveBeenCalledTimes(1))
  })

  it('offers the latest proof in Strg+K', async () => {
    const later = { ...writeOff, id: 'w2' }
    answer(written({ badDebts: [writeOff, later, recovery] }))
    renderInvoicePayments()
    await screen.findAllByTestId('bad-debt-entry')
    const palette = renderHook(() => useCurrentRecordActions({ entity: 'invoice', id: 'inv-1' })).result.current
    palette.find((action) => action.id === ENTITY_ACTION_IDS.invoiceBadDebtEvidence)?.onSelect()
    await waitFor(() =>
      expect(fetchWithAuth).toHaveBeenCalledWith('/api/invoices/inv-1/bad-debts/w2/evidence', expect.anything()),
    )
  })

  it('shows no history section without entries', async () => {
    answer(settlementOf({ badDebts: [] }))
    renderInvoicePayments()
    await screen.findByRole('button', { name: t.action })
    expect(screen.queryByRole('heading', { name: t.history.title })).not.toBeInTheDocument()
  })

  it('shows a reversed write-off without a second counter entry, and no buttons without the permission', async () => {
    currentAccess = withoutWriteOff()
    answer(written({ badDebts: [{ ...writeOff, reversedOn: isoDay(-1) }] }))
    renderInvoicePayments()
    const entry = await screen.findByTestId('bad-debt-entry')
    expect(entry).toHaveTextContent(t.history.reversedBadge)
    expect(within(entry).queryByRole('button')).not.toBeInTheDocument()
  })

  it('takes a transfer up to the written-off amount although nothing is open and says that VAT is booked again', async () => {
    answer(written({ badDebtOpen: '1200.00', badDebts: [writeOff] }))
    renderInvoicePayments()
    const dialog = await openDialog(deFinance.settlement.transfer.record)
    expect(dialog).toHaveTextContent(/Ausgebucht: €\s*1\.200,00/)
    const amount = field(dialog, deFinance.settlement.transfer.amount)
    expect(amount).toHaveValue('1200,00')
    change(field(dialog, deFinance.settlement.transfer.reference), 'Quote')
    const submit = within(dialog).getByRole('button', { name: deFinance.settlement.transfer.submit })
    expect(submit).toBeEnabled()
    change(amount, '1200,01')
    expect(submit).toBeDisabled()
  })
})
