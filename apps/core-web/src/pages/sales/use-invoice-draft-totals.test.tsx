import { useLayoutEffect, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/api/client'
import type { Customer, DiscountType, Invoice } from '@/api/types'
import { useInvoiceEditor, type InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import type { DraftDiscount } from '@/lib/invoice-discount'
import CONTRACT from '../../../../core-api/src/invoices/money.contract.json'
import { useInvoiceDraftTotals } from './use-invoice-draft-totals'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

type Example = {
  name: string
  lines: { id: string; quantity: number; unitPrice: number; taxRate: number; grossUnitPrice?: number; discountType?: DiscountType; discountValue?: number }[]
  documentDiscount?: { type: DiscountType; value: number }
  rounding: number
  gross: number
}

const line = (quantity: number, unit_price: number, tax_rate = 20, more: Partial<InvoiceEditorItem> = {}): InvoiceEditorItem => ({
  tempId: `${quantity}-${unit_price}-${tax_rate}`, description: 'Teil', quantity, unit_price, tax_rate, ...more,
})

interface Draft {
  items: InvoiceEditorItem[]
  discount?: DraftDiscount
  customer?: Partial<Customer>
  invoice?: Partial<Invoice>
}

/** The bar for a draft in the real editor. */
function useBar({ items, discount, customer, invoice }: Draft) {
  const editor = useInvoiceEditor()
  const { hydrateFromSnapshot } = editor
  useLayoutEffect(() => {
    hydrateFromSnapshot({ customer: customer as Customer, dueDate: null, supplyDate: null, supplyDateTo: null, items, globalDiscount: discount })
  }, [hydrateFromSnapshot, items, discount, customer])
  return useInvoiceDraftTotals({ id: 'inv-1', status: 'DRAFT', customer, ...invoice } as Invoice, editor)
}

function renderBar(draft: Draft) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const props = { customer: { type: 'PRIVATE' } as Partial<Customer>, ...draft }
  return renderHook(() => useBar(props), { wrapper }).result
}

const plain = (text: string | undefined) => text?.replace(/\s/g, ' ')
/** What the bar shows, by line. */
const shown = ({ leading = [], net, vat = [], gross }: ReturnType<typeof useBar>) =>
  Object.fromEntries([...leading, net, ...vat, ...(gross ? [gross] : [])].map(({ label, text }) => [label, plain(text)]))
/** Cents of an amount as it stands on the screen. */
const cents = (text: string) => Math.round(Number(text.replace(/[^\d,-]/g, '').replace(',', '.')) * 100)

beforeEach(() => {
  vi.mocked(fetchWithAuth).mockReset()
})

describe('useInvoiceDraftTotals', () => {
  it.each<[string, Draft, Record<string, string>]>([
    ['1.5 x 3.63 at 19 %', { items: [line(1.5, 3.63, 19)] }, { Netto: '€ 5,45', 'USt. 19 %': '€ 1,04', Brutto: '€ 6,49' }],
    ['two rates', { items: [line(2, 50), line(1, 30, 10)] }, { Netto: '€ 130,00', 'USt. 10 %': '€ 3,00', 'USt. 20 %': '€ 20,00', Brutto: '€ 153,00' }],
    [
      '49.95 less 10 %',
      { items: [line(1, 49.95, 20, { line_discount_type: 'PERCENTAGE', line_discount_value: 10 })] },
      { Netto: '€ 44,95', 'USt. 20 %': '€ 8,99', Brutto: '€ 53,94' },
    ],
    [
      '10 % off the whole invoice over two rates',
      { items: [line(1, 100), line(1, 50, 10)], discount: { type: 'PERCENTAGE', value: 10 } },
      { Zwischensumme: '€ 150,00', Rabatt: '-€ 15,00', Netto: '€ 135,00', 'USt. 10 %': '€ 4,50', 'USt. 20 %': '€ 18,00', Brutto: '€ 157,50' },
    ],
    [
      'a line priced incl. VAT',
      { items: [line(7, 29.17, 20, { gross_unit_price: 35 })] },
      { Netto: '€ 204,19', 'USt. 20 %': '€ 40,84', Rundung: '-€ 0,03', Brutto: '€ 245,00' },
    ],
    ['lines that cancel each other out', { items: [line(1, 276.78), line(1, 20.08), line(1, -296.86)] }, { Netto: '€ 0,00', 'USt. 20 %': '€ 0,00', Brutto: '€ 0,00' }],
  ])('WHEN the draft has %s THEN the bar shows exactly these amounts', (_case, draft, expected) => {
    expect(shown(renderBar(draft).current)).toEqual(expected)
  })

  it.each(CONTRACT as Example[])('WHEN the draft is "$name" THEN net, VAT and rounding on the screen add up to gross', (example) => {
    const items = example.lines.map(({ id, quantity, unitPrice, taxRate, grossUnitPrice, discountType, discountValue }) =>
      line(quantity, unitPrice, taxRate, { tempId: id, gross_unit_price: grossUnitPrice, line_discount_type: discountType, line_discount_value: discountValue }))
    const { net, vat = [], gross } = renderBar({ items, discount: example.documentDiscount }).current

    expect(cents(gross!.text)).toBe(Math.round(example.gross * 100))
    expect([net, ...vat].reduce((sum, { text }) => sum + cents(text), 0)).toBe(cents(gross!.text))
    expect(vat.some(({ id }) => id === 'rounding')).toBe(example.rounding !== 0)
  })

  it.each([['COMPANY', true], ['PRIVATE', false]] as const)('WHEN the customer is %s THEN net stands out: %s', (type, stands) => {
    vi.mocked(fetchWithAuth).mockImplementation(() => new Promise(() => {}))
    expect(renderBar({ items: [line(1, 10)], customer: { type } }).current.netStands).toBe(stands)
  })

  it('WHEN the margin scheme applies THEN the bar shows only gross', () => {
    const bar = renderBar({ items: [line(1, 9000, 0)], invoice: { tax_mode: 'MARGIN_SCHEME' }, discount: { type: 'FLAT_AMOUNT', value: 500 } }).current
    expect(shown(bar)).toEqual({ Brutto: '€ 8.500,00' })
    expect(bar.gross).toBeUndefined()
  })

  it('WHEN the customer is private and at home THEN the tax case is not asked for', () => {
    renderBar({ items: [line(1, 100)], customer: { type: 'PRIVATE', address_country: 'AT' } })
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it.each([
    ['IC_SUPPLY', [line(1, 100), line(1, 50, 10)], { Netto: '€ 150,00', 'USt.': '€ 0,00', Brutto: '€ 150,00' }],
    ['IC_SUPPLY', [line(7, 29.17, 20, { gross_unit_price: 35 })], { Netto: '€ 204,19', 'USt.': '€ 0,00', Brutto: '€ 204,19' }],
    ['DOMESTIC', [line(1, 100), line(1, 50, 10)], { Netto: '€ 150,00', 'USt. 10 %': '€ 5,00', 'USt. 20 %': '€ 20,00', Brutto: '€ 175,00' }],
  ])('WHEN the tax case is %s THEN the bar states the VAT of that case: %#', async (taxCase, items, expected) => {
    vi.mocked(fetchWithAuth).mockImplementation(async () => new Response(JSON.stringify({ taxCase }), { status: 200 }))
    const bar = renderBar({ items, customer: { type: 'COMPANY' } })
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await waitFor(() => expect(shown(bar.current)).toEqual(expected))
  })
})
