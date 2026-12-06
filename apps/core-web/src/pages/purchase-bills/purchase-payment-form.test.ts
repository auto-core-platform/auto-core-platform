import { describe, expect, it } from 'vitest'
import { buildPaymentPayload, initialPaymentValues } from './purchase-payment-form'

describe('purchase payment form (AUT-1526)', () => {
    it('WHEN the dialog opens THEN date is today and amount is the open amount with comma', () => {
        expect(initialPaymentValues('2026-12-06', 763.2)).toEqual({
            paidAt: '2026-12-06',
            amount: '763,20',
            discount: '',
            note: '',
        })
    })

    it('WHEN a partial amount with Skonto and note is entered THEN the payload carries all of them', () => {
        const result = buildPaymentPayload(
            { paidAt: '2026-12-06', amount: '100,5', discount: '2', note: ' Anzahlung ' },
            763.2,
        )
        expect(result).toEqual({
            payload: { paidAt: '2026-12-06', amount: 100.5, discountAmount: 2, note: 'Anzahlung' },
        })
    })

    it('WHEN amount plus Skonto exceeds the open amount THEN exceedsOpen', () => {
        expect(buildPaymentPayload({ paidAt: '2026-12-06', amount: '100', discount: '1', note: '' }, 100)).toEqual({
            error: 'exceedsOpen',
        })
    })

    it('WHEN the amount is empty, zero or malformed THEN amountInvalid', () => {
        for (const amount of ['', '0', 'abc', '-5']) {
            expect(buildPaymentPayload({ paidAt: '2026-12-06', amount, discount: '', note: '' }, 100)).toEqual({
                error: 'amountInvalid',
            })
        }
    })

    it('WHEN the date is missing THEN dateRequired', () => {
        expect(buildPaymentPayload({ paidAt: '', amount: '5', discount: '', note: '' }, 100)).toEqual({
            error: 'dateRequired',
        })
    })
})
