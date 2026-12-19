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

    it('WHEN the amount is empty, zero or negative THEN amountInvalid', () => {
        for (const amount of ['', '0', '-5']) {
            expect(buildPaymentPayload({ paidAt: '2026-12-06', amount, discount: '', note: '' }, 100)).toEqual({
                error: 'amountInvalid',
            })
        }
    })

    it('WHEN the amount or Skonto is malformed THEN amountFormat, not "above 0"', () => {
        for (const amount of ['abc', '1.2.3', '12,345']) {
            expect(buildPaymentPayload({ paidAt: '2026-12-06', amount, discount: '', note: '' }, 100000)).toEqual({
                error: 'amountFormat',
            })
        }
        expect(buildPaymentPayload({ paidAt: '2026-12-06', amount: '5', discount: 'x', note: '' }, 100)).toEqual({
            error: 'amountFormat',
        })
    })

    it('WHEN the amount has a thousand dot THEN "1.200" is 1200 and "14.814,80" is 14814.80 (AUT-2764)', () => {
        expect(buildPaymentPayload({ paidAt: '2026-12-06', amount: '1.200', discount: '', note: '' }, 20000)).toEqual({
            payload: { paidAt: '2026-12-06', amount: 1200 },
        })
        expect(buildPaymentPayload({ paidAt: '2026-12-06', amount: '14.814,80', discount: '1.000', note: '' }, 20000)).toEqual({
            payload: { paidAt: '2026-12-06', amount: 14814.8, discountAmount: 1000 },
        })
    })

    it('WHEN the date is missing THEN dateRequired', () => {
        expect(buildPaymentPayload({ paidAt: '', amount: '5', discount: '', note: '' }, 100)).toEqual({
            error: 'dateRequired',
        })
    })

    describe('bill terms (AUT-2573)', () => {
        const terms = {
            invoiceDate: '2026-12-01',
            total: 100,
            skontoPercent: 2,
            skontoDeadline: '2026-12-24',
            canOverrideSkonto: false,
        }
        const values = { paidAt: '2026-12-10', amount: '98', discount: '2', note: '' }

        it('WHEN Skonto equals the allowed maximum THEN it is sent', () => {
            expect(buildPaymentPayload(values, 100, terms)).toEqual({
                payload: { paidAt: '2026-12-10', amount: 98, discountAmount: 2 },
            })
        })

        it('WHEN Skonto is 0.02 above the maximum THEN skontoNotAllowed, 0.01 slack passes', () => {
            expect(buildPaymentPayload({ ...values, amount: '50', discount: '2,02' }, 100, terms)).toEqual({
                error: 'skontoNotAllowed',
            })
            expect('payload' in buildPaymentPayload({ ...values, amount: '50', discount: '2,01' }, 100, terms)).toBe(true)
        })

        it('WHEN Skonto is paid after the deadline THEN skontoNotAllowed', () => {
            expect(buildPaymentPayload({ ...values, paidAt: '2026-12-25' }, 100, terms)).toEqual({
                error: 'skontoNotAllowed',
            })
        })

        it('WHEN the bill has no Skonto terms THEN any Skonto is skontoNotAllowed', () => {
            expect(buildPaymentPayload(values, 100, { ...terms, skontoPercent: null, skontoDeadline: null })).toEqual({
                error: 'skontoNotAllowed',
            })
        })

        it('WHEN a holder of the override deviates THEN a note is required, with note it is sent', () => {
            const override = { ...terms, canOverrideSkonto: true }
            const deviating = { ...values, amount: '50', discount: '50' }
            expect(buildPaymentPayload(deviating, 100, override)).toEqual({ error: 'noteRequired' })
            expect(buildPaymentPayload({ ...deviating, note: 'Kulanz' }, 100, override)).toEqual({
                payload: { paidAt: '2026-12-10', amount: 50, discountAmount: 50, note: 'Kulanz' },
            })
        })

        it('WHEN amount 0 comes with Skonto THEN amountForSkonto', () => {
            expect(buildPaymentPayload({ ...values, amount: '0', discount: '100' }, 100, terms)).toEqual({
                error: 'amountForSkonto',
            })
        })

        it('WHEN the date is before the invoice date THEN dateBeforeInvoice, the same day passes', () => {
            expect(buildPaymentPayload({ ...values, paidAt: '2026-11-30' }, 100, terms)).toEqual({
                error: 'dateBeforeInvoice',
            })
            expect('payload' in buildPaymentPayload({ ...values, paidAt: '2026-12-01' }, 100, terms)).toBe(true)
        })
    })
})
