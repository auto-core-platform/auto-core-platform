import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import type { ReceivablesSummary } from '@/api/receivables'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { triggerBlobDownload } from '@/lib/download'
import deErrors from '../../../../../locales/de/errors.json'
import deFinance from '../../../../../locales/de/finance.json'
import enFinance from '../../../../../locales/en/finance.json'
import { CustomerFileStatement, CustomerStatementButton } from './customer-statement'

const state = vi.hoisted(() => ({ role: 'ACCOUNTING' as FixtureRole, summary: undefined as unknown }))

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/lib/download', () => ({ triggerBlobDownload: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(state.role) }))
vi.mock('@/api/receivables', () => ({ useCustomerReceivablesSummary: () => ({ data: state.summary }) }))

const CUSTOMER = '11111111-1111-4111-8111-111111111111'
const t = deFinance.receivables.statement
const summary = (over: Partial<ReceivablesSummary> = {}) => ({ invoiceCount: 1, nonEurInvoiceCount: 0, customerCredit: '0.00', ...over })

const entries = [
  { legalEntityId: 'le-1', legalEntityName: 'Erste GmbH', filename: 'Kontoauszug-Erste.pdf' },
  { legalEntityId: 'le-2', legalEntityName: 'Zweite GmbH', filename: 'Kontoauszug-Zweite.pdf' },
]

function answer(statements: unknown[], pdf: (url: string) => Response = () => new Response('%PDF')) {
  vi.mocked(fetchWithAuth).mockImplementation((url) =>
    Promise.resolve(String(url).includes('/statement.pdf') ? pdf(String(url)) : new Response(JSON.stringify({ statements }))),
  )
}

const click = async (name = t.action) => fireEvent.click(await screen.findByRole('button', { name }))

function PaletteProbe() {
  const items = useCurrentRecordActions({ entity: 'customer', id: CUSTOMER })
  return <output data-testid='palette'>{items.map((item) => item.id).join(',')}</output>
}

beforeEach(async () => {
  await i18n.changeLanguage('de')
  state.role = 'ACCOUNTING'
  state.summary = summary()
  vi.mocked(fetchWithAuth).mockReset()
  vi.mocked(triggerBlobDownload).mockReset()
  vi.mocked(toast.error).mockReset()
  vi.mocked(toast.info).mockReset()
  answer(entries)
})

afterEach(cleanup)

describe('customer statement (AUT-4210)', () => {
  it('downloads one PDF per legal entity with one click and only reads, so nothing is sent', async () => {
    render(<CustomerFileStatement customerId={CUSTOMER} />)
    await click()
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledTimes(2))
    expect(vi.mocked(triggerBlobDownload).mock.calls.map((call) => call[1])).toEqual(['Kontoauszug-Erste.pdf', 'Kontoauszug-Zweite.pdf'])
    const calls = vi.mocked(fetchWithAuth).mock.calls
    expect(calls.map((call) => String(call[0]).split('/').at(-1))).toEqual(['statements', 'statement.pdf?legalEntityId=le-1', 'statement.pdf?legalEntityId=le-2'])
    expect(calls.map((call) => call[1]?.method ?? 'GET')).toEqual(['GET', 'GET', 'GET'])
  })

  it('offers the statement in Cmd+K while the button is on screen', async () => {
    render(
      <>
        <CustomerFileStatement customerId={CUSTOMER} />
        <PaletteProbe />
      </>,
    )
    await waitFor(() => expect(screen.getByTestId('palette')).toHaveTextContent('receivables.customerStatement'))
  })

  it('shows no button without open items or credit', () => {
    state.summary = summary({ invoiceCount: 0 })
    render(<CustomerFileStatement customerId={CUSTOMER} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows the button for credit alone', async () => {
    state.summary = summary({ invoiceCount: 0, customerCredit: '82.00' })
    render(<CustomerFileStatement customerId={CUSTOMER} />)
    expect(await screen.findByRole('button', { name: t.action })).toBeInTheDocument()
  })

  it('shows no button without finance.receivables.read', () => {
    state.role = 'SALES'
    render(<CustomerStatementButton customerId={CUSTOMER} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('says so when there is nothing to state', async () => {
    answer([])
    render(<CustomerStatementButton customerId={CUSTOMER} />)
    await click()
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(t.none))
    expect(triggerBlobDownload).not.toHaveBeenCalled()
  })

  it('shows the translated reason of one failed legal entity and still downloads the other', async () => {
    answer(entries, (url) =>
      url.endsWith('le-1')
        ? new Response(JSON.stringify({ code: 'RECEIVABLES_STATEMENT_BANK_DETAILS_MISSING' }), { status: 422 })
        : new Response('%PDF'),
    )
    render(<CustomerStatementButton customerId={CUSTOMER} />)
    await click()
    await waitFor(() => expect(triggerBlobDownload).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(deErrors.codes.RECEIVABLES_STATEMENT_BANK_DETAILS_MISSING)
  })

  it('has an English label', async () => {
    await i18n.changeLanguage('en')
    await ensureNamespaceLoaded('finance')
    render(<CustomerStatementButton customerId={CUSTOMER} />)
    expect(await screen.findByRole('button', { name: enFinance.receivables.statement.action })).toBeInTheDocument()
  })
})
