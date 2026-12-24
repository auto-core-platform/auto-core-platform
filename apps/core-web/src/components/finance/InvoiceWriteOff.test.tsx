import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import deFinance from '../../../../../locales/de/finance.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { WriteOffReceiptPrintSheet, type WriteOff } from './InvoiceWriteOff'

registerGermanUiForTests()
afterEach(cleanup)

const copy = deFinance.settlement.writeOff.receipt
const note = 'Differenzbesteuerung gemäß § 24 UStG 1994 (Gebrauchtgegenstände).'

const writeOff = (over: Partial<WriteOff> = {}): WriteOff => ({
  id: 'wo-1',
  reason: 'SKONTO',
  amount: '51.30',
  net: '42.75',
  tax: '8.55',
  bookedOn: '2026-11-10',
  createdAt: '2026-11-10T10:00:00.000Z',
  createdByName: 'Anna Buchhaltung',
  reversed: false,
  issuerName: 'Autohaus Beispiel',
  issuerVatId: 'ATU12345678',
  marginScheme: false,
  marginSchemeLegalNote: null,
  ...over,
})

function receipt(over?: Partial<WriteOff>) {
  render(<WriteOffReceiptPrintSheet writeOff={writeOff(over)} invoiceNumber="RE-2026-0020" customerName="Max Mustermann" />)
  return screen.getByTestId('write-off-receipt')
}

describe('WriteOffReceiptPrintSheet (AUT-2915)', () => {
  it('shows net, VAT and the input VAT sentence on a standard invoice', () => {
    const sheet = receipt()
    for (const text of [copy.net, copy.tax, copy.gross, copy.note]) expect(within(sheet).getByText(text)).toBeInTheDocument()
    expect(sheet.textContent).toContain('42,75')
    expect(sheet.textContent).toContain('8,55')
  })

  it('shows only the gross amount and the margin-scheme note on a margin invoice', () => {
    const sheet = receipt({ marginScheme: true, marginSchemeLegalNote: note })
    expect(within(sheet).getByText(copy.gross)).toBeInTheDocument()
    expect(within(sheet).getByText(note)).toBeInTheDocument()
    expect(sheet.textContent).toContain('51,30')
    for (const text of [copy.net, copy.tax, copy.note]) expect(within(sheet).queryByText(text)).not.toBeInTheDocument()
    expect(sheet.textContent).not.toContain('42,75')
    expect(sheet.textContent).not.toContain('8,55')
  })
})
