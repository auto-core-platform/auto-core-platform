import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Invoice } from '@/api/types'
import { i18n } from '@/lib/i18n'
import enWorkshop from '../../../../../../locales/en/workshop.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CheckoutInvoiceDiscount } from './CheckoutInvoiceDiscount'

registerGermanUiForTests()

afterEach(cleanup)

const draft = (over: Partial<Invoice> = {}) =>
  ({
    id: 'inv-1',
    status: 'DRAFT',
    tax_mode: 'STANDARD',
    total_gross: '360.00',
    global_discount_type: null,
    global_discount_value: null,
    ...over,
  }) as Invoice

const onInvalid = vi.fn()

function show(invoice: Invoice | null, { locked = false, saved = true } = {}) {
  const onSave = vi.fn().mockResolvedValue(saved)
  onInvalid.mockClear()
  render(<CheckoutInvoiceDiscount invoice={invoice} locked={locked} onSave={onSave} onInvalid={onInvalid} />)
  return onSave
}

const discountField = () => screen.getByRole('textbox', { name: 'Rabatt gesamt' })
const priceField = () => screen.getByRole('textbox', { name: 'Endpreis brutto' })

const takeoverLine = () => screen.queryByTestId('checkout-invoice-discount-takeover')
const tenPercent = { invoice_number: 'R-1', type: 'PERCENTAGE', value: '10.00', taken_over: true } as const

const modeSelect = () => screen.getByRole('combobox', { name: 'Art des Gesamtrabatts' })
const chooseMode = (value: string) => fireEvent.change(modeSelect(), { target: { value } })

function type(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } })
  fireEvent.blur(field)
}

describe('CheckoutInvoiceDiscount (AUT-4064)', () => {
  it('WHEN a percentage is entered THEN it is saved as the invoice discount', () => {
    const onSave = show(draft())
    type(discountField(), '7,5')
    expect(onSave).toHaveBeenCalledWith({ globalDiscountType: 'PERCENTAGE', globalDiscountValue: 7.5 })
  })

  it('WHEN a final price is entered and Enter pressed THEN the target gross is saved', () => {
    const onSave = show(draft())
    fireEvent.change(priceField(), { target: { value: '€ 300' } })
    fireEvent.keyDown(priceField(), { key: 'Enter' })
    expect(onSave).toHaveBeenCalledWith({ targetGross: 300 })
  })

  it('WHEN the draft stores a EUR discount THEN the field shows it, and emptying it removes it', () => {
    const onSave = show(draft({ global_discount_type: 'FLAT_AMOUNT', global_discount_value: '12.50' }))
    expect(discountField()).toHaveValue('12,5')
    expect(modeSelect()).toHaveValue('FLAT_AMOUNT')
    type(discountField(), '')
    expect(onSave).toHaveBeenCalledWith({ globalDiscountType: null, globalDiscountValue: null })
  })

  it('WHEN nothing is typed THEN leaving the fields saves nothing', () => {
    const onSave = show(draft())
    fireEvent.blur(discountField())
    fireEvent.blur(priceField())
    expect(onSave).not.toHaveBeenCalled()
  })

  it.each([
    ['Rabatt gesamt', '150'],
    ['Rabatt gesamt', 'abc'],
    ['Endpreis brutto', '0'],
    ['Endpreis brutto', '1,234'],
  ])('WHEN "%s" gets "%s" THEN an error shows and nothing is saved', (name, value) => {
    const onSave = show(draft())
    type(screen.getByRole('textbox', { name }), value)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
  })

  it.each([
    ['1.200', 1200],
    ['1.200,00', 1200],
    ['1200', 1200],
    ['1.000', 1000],
  ])('WHEN "%s" is typed as price or EUR discount THEN it means %s', (text, amount) => {
    const onSave = show(draft({ total_gross: '3600.00', global_discount_type: 'FLAT_AMOUNT', global_discount_value: '5' }))
    type(priceField(), text)
    type(discountField(), text)
    expect(onSave).toHaveBeenCalledWith({ targetGross: amount })
    expect(onSave).toHaveBeenCalledWith({ globalDiscountType: 'FLAT_AMOUNT', globalDiscountValue: amount })
  })

  it('WHEN the stored discount changes after a mode choice THEN the field follows it and leaving saves nothing', () => {
    const onSave = vi.fn().mockResolvedValue(true)
    const { rerender } = render(
      <CheckoutInvoiceDiscount
        invoice={draft({ global_discount_type: 'FLAT_AMOUNT', global_discount_value: '10' })}
        locked={false}
        onSave={onSave}
      />,
    )
    chooseMode('PERCENTAGE')
    expect(modeSelect()).toHaveValue('PERCENTAGE')
    const stored = (over: Partial<Invoice>) => (
      <CheckoutInvoiceDiscount invoice={draft(over)} locked={false} onSave={onSave} />
    )
    rerender(stored({ global_discount_type: 'PERCENTAGE', global_discount_value: '10' }))
    rerender(stored({ global_discount_type: 'FLAT_AMOUNT', global_discount_value: '50.00' }))
    onSave.mockClear()
    fireEvent.focus(discountField())
    fireEvent.blur(discountField())
    expect(modeSelect()).toHaveValue('FLAT_AMOUNT')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('WHEN the unit is switched and back THEN a valid stored discount is not left marked invalid', () => {
    const onSave = show(draft({ global_discount_type: 'FLAT_AMOUNT', global_discount_value: '250' }))
    chooseMode('PERCENTAGE')
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(onInvalid).toHaveBeenLastCalledWith(true)
    chooseMode('FLAT_AMOUNT')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(onInvalid).toHaveBeenLastCalledWith(false)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('WHEN the discount is invalid and the empty price is left THEN the error and the block stay', () => {
    show(draft())
    type(discountField(), '150')
    fireEvent.focus(priceField())
    fireEvent.blur(priceField())
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(onInvalid).toHaveBeenLastCalledWith(true)
  })

  it('WHEN a price was refused and the discount is typed THEN the block stays', async () => {
    show(draft(), { saved: false })
    type(priceField(), '999')
    await vi.waitFor(() => expect(onInvalid).toHaveBeenLastCalledWith(true))
    fireEvent.change(discountField(), { target: { value: '5' } })
    expect(onInvalid).toHaveBeenLastCalledWith(true)
  })

  it('WHEN the save is refused THEN the typed price stays in the field', async () => {
    const onSave = show(draft(), { saved: false })
    type(priceField(), '999')
    await Promise.resolve()
    expect(onSave).toHaveBeenCalled()
    expect(priceField()).toHaveValue('999')
  })

  it('WHEN an entry is invalid THEN the invoice buttons are blocked until it is corrected', () => {
    show(draft())
    type(discountField(), '150')
    expect(onInvalid).toHaveBeenLastCalledWith(true)
    fireEvent.change(discountField(), { target: { value: '15' } })
    expect(onInvalid).toHaveBeenLastCalledWith(false)
  })

  it('WHEN the server refuses a price THEN the invoice buttons are blocked', async () => {
    show(draft(), { saved: false })
    type(priceField(), '999')
    await vi.waitFor(() => expect(onInvalid).toHaveBeenLastCalledWith(true))
  })

  it('WHEN there is no draft yet THEN one line says from when the fields apply', () => {
    show(null)
    expect(screen.getByTestId('checkout-invoice-discount-later')).toHaveTextContent(
      'Gesamtrabatt und Endpreis ab Rechnungsentwurf',
    )
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it.each([
    ['locked', draft(), true],
    ['issued', draft({ status: 'ISSUED' }), false],
    ['not standard-taxed', draft({ tax_mode: 'MARGIN_SCHEME' }), false],
  ])('WHEN the invoice is %s THEN no fields show', (_name, invoice, locked) => {
    show(invoice, { locked })
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it.each([
    ['PERCENTAGE', '10.00', true, 'Rabatt 10 % aus R-1 übernommen'],
    ['PERCENTAGE', '7.25', true, 'Rabatt 7,25 % aus R-1 übernommen'],
    ['FLAT_AMOUNT', '50.00', true, 'Rabatt € 50,00 aus R-1 übernommen'],
    ['FLAT_AMOUNT', '50.00', false, 'Rabatt € 50,00 aus R-1 nicht übernommen: passt nicht zur neuen Rechnung'],
  ] as const)('WHEN the credited invoice had %s %s (taken over: %s) THEN the draft says "%s"', (type, value, taken_over, text) => {
    show(draft({ discount_takeover: { invoice_number: 'R-1', type, value, taken_over } }))
    expect(takeoverLine()).toHaveTextContent(text)
  })

  it('WHEN the saved draft no longer names a source THEN the line is gone', () => {
    const view = (over: Partial<Invoice>) => (
      <CheckoutInvoiceDiscount invoice={draft(over)} locked={false} onSave={vi.fn()} />
    )
    const { rerender } = render(view({ discount_takeover: tenPercent }))
    expect(takeoverLine()).toBeInTheDocument()
    rerender(view({ global_discount_type: 'PERCENTAGE', global_discount_value: '5.00' }))
    expect(takeoverLine()).not.toBeInTheDocument()
  })

  it.each([
    [true, 'Entwurf mit Rabatt 10 % aus R-1: € 143,25'],
    [false, 'Rabatt 10 % aus R-1 nicht übernommen: passt nicht zur neuen Rechnung'],
  ])('WHEN there is no draft yet (taken over: %s) THEN the line says "%s"', (taken_over, text) => {
    render(
      <CheckoutInvoiceDiscount
        invoice={null}
        locked={false}
        onSave={vi.fn()}
        upcomingDiscount={{ takeover: { ...tenPercent, taken_over }, gross: '143.25' }}
      />,
    )
    expect(takeoverLine()).toHaveTextContent(text)
    expect(screen.getByTestId('checkout-invoice-discount-later')).toBeInTheDocument()
  })

  it('has English texts', async () => {
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
    await i18n.changeLanguage('en')
    show(draft({ discount_takeover: tenPercent }))
    expect(takeoverLine()).toHaveTextContent('Discount 10 % taken over from R-1')
    expect(screen.getByRole('textbox', { name: 'Total discount' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Final gross price' })).toBeInTheDocument()
  })
})
