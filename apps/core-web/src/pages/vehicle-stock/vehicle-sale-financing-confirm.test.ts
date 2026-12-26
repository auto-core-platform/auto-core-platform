import { describe, expect, it } from 'vitest'

import { assessBankSuggestion } from '@/components/finance/bank-suggestion-confidence'
import type { BankSuggestion } from '@/api/useBankReconciliation'
import { i18n } from '@/lib/i18n'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { buildVehicleSaleConfirmSummary, type VehicleSaleConfirmInput } from './vehicle-sale-confirm'

const de = deVehicleStock.sale.confirm

const summary = (financing: VehicleSaleConfirmInput['financing']) =>
  buildVehicleSaleConfirmSummary(i18n.getFixedT('de', 'vehicleStock'), {
    vehicle: undefined,
    customer: null,
    price: 25000,
    handoverDate: '',
    invoiceDay: '2000-01-01',
    buyerIsConsumer: true,
    garantieMonths: null,
    tradeIn: null,
    taxScheme: 'standard',
    financing,
  })

describe('AUT-4600: the finalize question of a financed sale', () => {
  it('warns about a missing approval, then about missing money, and stops once paid', () => {
    expect(summary({ kind: 'LOAN', state: 'REQUESTED' })).toContain(de.financingNotApproved)
    expect(summary({ kind: 'LOAN', state: 'REFUSED' })).toContain(de.financingNotApproved)
    expect(summary({ kind: 'LEASING', state: 'APPROVED' })).toContain(de.financingNotPaid)
    const paid = summary({ kind: 'LOAN', state: 'PAID_OUT' })
    expect(paid).not.toContain(de.financingNotPaid)
    expect(paid).not.toContain(de.financingNotApproved)
  })

  it('adds nothing to a sale paid with own money', () => {
    expect(summary(null)).not.toContain(de.financingNotApproved)
  })

  it('is sure of a bank payment that names the contract number', () => {
    const suggestion = {
      invoiceNumber: 'RE-2000-0001',
      reasons: [{ code: 'CONTRACT_NO_IN_REFERENCE', value: 'KR-4711' }],
    } as unknown as BankSuggestion

    expect(assessBankSuggestion(suggestion, 'Kredit KR-4711').confidence).toBe('SURE')
  })
})
