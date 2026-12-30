import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaxCaseView } from '@/api/tax-case'
import type { Invoice } from '@/api/types'
import { fetchWithAuth } from '@/api/client'
import { InvoiceDraftTotals } from '@/pages/sales/InvoiceDraftTotals'
import { formattedCurrencyPattern } from '@/test/format-assertions'
import deSales from '../../../../../locales/de/sales.json'
import { TaxCaseCard } from './TaxCaseCard'
import { mayNeedTaxCase } from './tax-case-state'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const TEXT = deSales.taxCase

const view = (overrides: Partial<TaxCaseView> = {}): TaxCaseView => ({
  taxCase: 'DOMESTIC',
  suggestion: 'IC_SUPPLY',
  options: [
    { taxCase: 'DOMESTIC', missing: [] },
    { taxCase: 'IC_SUPPLY', missing: [] },
    { taxCase: 'REVERSE_CHARGE', missing: [] },
    { taxCase: 'EXPORT', missing: ['customer_country_not_third'] },
    { taxCase: 'THIRD_COUNTRY_SERVICE', missing: ['customer_country_not_third'] },
  ],
  sellerVatId: 'ATU12345678',
  customerVatId: 'DE123456789',
  viesResult: null,
  viesCheckedOn: null,
  viesMissingConfirmed: false,
  proofPresent: false,
  draftUpdatedAt: null,
  ...overrides,
})

const draft = (type: 'PRIVATE' | 'COMPANY') =>
  ({ id: 'inv-1', status: 'DRAFT', updatedAt: 'v1', customer: { type } }) as unknown as Invoice

const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

function renderWithClient(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

const card = () => renderWithClient(<TaxCaseCard target={{ kind: 'invoice', id: 'inv-1' }} />)
const select = () => screen.findByRole('combobox', { name: TEXT.title })
const savedBody = () => {
  const call = vi.mocked(fetchWithAuth).mock.calls.find(([, init]) => init?.method === 'PUT')
  return call ? JSON.parse(String(call[1]?.body)) : null
}

describe('TaxCaseCard (AUT-3330)', () => {
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
    vi.mocked(fetchWithAuth).mockImplementation(async () => respond(view()))
  })

  it('proposes a case, disables the ones whose conditions are unmet and saves the pick', async () => {
    card()

    expect(await select()).toHaveValue('DOMESTIC')
    expect(screen.getByText(TEXT.suggestion.replace('{{name}}', TEXT.cases.IC_SUPPLY))).toBeInTheDocument()
    expect(screen.getByRole('option', { name: TEXT.cases.EXPORT })).toBeDisabled()
    expect(screen.getByText(`${TEXT.cases.EXPORT}: ${TEXT.missing.customer_country_not_third}`)).toBeInTheDocument()

    fireEvent.change(await select(), { target: { value: 'IC_SUPPLY' } })

    await waitFor(() => expect(savedBody()).toMatchObject({ taxCase: 'IC_SUPPLY' }))
  })

  it('offers only the domestic case and says why while the reason holds (AUT-4790)', async () => {
    renderWithClient(<TaxCaseCard target={{ kind: 'vehicleSale', id: 'sale-1' }} taxFreeBlockedReason={TEXT.openDownPayment} />)

    expect(await select()).toHaveAccessibleDescription(TEXT.openDownPayment)
    expect(screen.getByRole('option', { name: TEXT.cases.DOMESTIC })).toBeEnabled()
    expect(screen.getByRole('option', { name: TEXT.cases.IC_SUPPLY })).toBeDisabled()
    expect(screen.getByRole('option', { name: TEXT.cases.REVERSE_CHARGE })).toBeDisabled()
  })

  it.each([
    ['a result without a date', { viesResult: 'VALID' as const }, true],
    ['result and date', { viesResult: 'VALID' as const, viesCheckedOn: '2026-01-05' }, false],
    ['an invalid result', { viesResult: 'INVALID' as const }, false],
  ])('with %s asks to confirm a missing check: %#', async (_name, vies, asks) => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => respond(view({ taxCase: 'IC_SUPPLY', ...vies })))
    card()
    await select()

    expect(screen.queryByRole('checkbox', { name: TEXT.viesConfirm }) !== null).toBe(asks)
  })

  it('warns without a VIES check, takes the confirmation and notes that a missing proof becomes a task', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => respond(view({ taxCase: 'IC_SUPPLY' })))
    card()

    expect(await screen.findByRole('status')).toHaveTextContent(TEXT.viesWarning)
    expect(screen.getByText(TEXT.proofTask)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: TEXT.viesConfirm }))

    await waitFor(() => expect(savedBody()).toMatchObject({ taxCase: 'IC_SUPPLY', viesMissingConfirmed: true }))
  })

  it('asks for the date of a recorded VIES check and for no confirmation', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () =>
      respond(view({ taxCase: 'REVERSE_CHARGE', viesResult: 'VALID', viesCheckedOn: '2026-01-05' })),
    )
    card()

    expect(await screen.findByLabelText(TEXT.viesDate)).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: TEXT.viesConfirm })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: TEXT.proofPresent })).not.toBeInTheDocument()
  })

  it('says why a stored case no longer fits', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => respond(view({ taxCase: 'EXPORT' })))
    card()

    expect(await screen.findByRole('alert')).toHaveTextContent(TEXT.missing.customer_country_not_third)
  })

  it('shows nothing when the case cannot be read', async () => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => respond({ message: 'no' }, 403))
    card()

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(screen.queryByTestId('tax-case-card')).not.toBeInTheDocument()
  })

  const noDiscount = { globalDiscount: null, discountBase: 100, onGlobalDiscountChange: vi.fn() }

  it('does not ask for a private customer at home', () => {
    renderWithClient(
      <InvoiceDraftTotals invoice={draft('PRIVATE')} totals={{ subtotal: 100, discountTotal: 0, net: 100, taxTotal: 20, total: 120 }} {...noDiscount} />,
    )

    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(mayNeedTaxCase({ type: 'PRIVATE', address_country: 'AT' })).toBe(false)
    expect(mayNeedTaxCase({ type: 'PRIVATE', address_country: 'CH' })).toBe(true)
    expect(mayNeedTaxCase({ type: 'COMPANY' })).toBe(true)
    expect(mayNeedTaxCase({ type: 'PRIVATE' }, 'EXPORT')).toBe(true)
  })

  it.each([
    ['IC_SUPPLY', 100],
    ['DOMESTIC', 120],
  ] as const)('shows the draft totals of the case %s', async (taxCase, gross) => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => respond(view({ taxCase })))
    renderWithClient(
      <InvoiceDraftTotals invoice={draft('COMPANY')} totals={{ subtotal: 100, discountTotal: 0, net: 100, taxTotal: 20, total: 120 }} {...noDiscount} />,
    )

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText(deSales.invoices.draft.total).nextSibling).toHaveTextContent(formattedCurrencyPattern(gross)))
  })
})
