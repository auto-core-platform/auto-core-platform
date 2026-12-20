import { describe, expect, it } from 'vitest'
import { buildPaymentPayload, changePaymentValue, initialPaymentValues, withSkonto } from './purchase-payment-form'
import { skontoState } from './purchase-payment-skonto'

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

describe('Skonto pre-fill (AUT-2765)', () => {
    const terms = { total: 3000, skontoPercent: 2, skontoDeadline: '2026-12-26', discountUsed: 0 }

    it('WHEN the date is inside the deadline THEN amount and Skonto are pre-filled (2.940,00 + 60,00)', () => {
        expect(initialPaymentValues('2026-12-19', 3000, terms)).toEqual({
            paidAt: '2026-12-19',
            amount: '2940,00',
            discount: '60,00',
            note: '',
        })
        expect(buildPaymentPayload(initialPaymentValues('2026-12-19', 3000, terms), 3000, { ...terms, invoiceDate: '2026-12-01', canOverrideSkonto: false })).toEqual({
            payload: { paidAt: '2026-12-19', amount: 2940, discountAmount: 60 },
        })
    })

    it('WHEN the deadline passed or Skonto is used THEN the full rest is pre-filled', () => {
        expect(initialPaymentValues('2026-12-27', 3000, terms)).toMatchObject({ amount: '3000,00', discount: '' })
        expect(initialPaymentValues('2026-12-19', 1500, { ...terms, discountUsed: 60 })).toMatchObject({
            amount: '1500,00',
            discount: '',
        })
    })

    it('WHEN the bill has no Skonto terms THEN nothing changes', () => {
        expect(initialPaymentValues('2026-12-19', 100, { ...terms, skontoPercent: null, skontoDeadline: null })).toMatchObject({
            amount: '100,00',
            discount: '',
        })
    })

    it('WHEN the date moves past the deadline and back THEN the deduction follows a full payment', () => {
        const start = initialPaymentValues('2026-12-19', 3000, terms)
        const late = changePaymentValue(start, 'paidAt', '2026-12-27', 3000, terms)
        expect(late).toMatchObject({ amount: '3000,00', discount: '' })
        expect(changePaymentValue(late, 'paidAt', '2026-12-26', 3000, terms)).toMatchObject({
            amount: '2940,00',
            discount: '60,00',
        })
    })

    it('WHEN the amount is lowered to a partial payment THEN the pre-filled Skonto is dropped', () => {
        const start = initialPaymentValues('2026-12-19', 3000, terms)
        const partial = changePaymentValue(start, 'amount', '1000', 3000, terms)
        expect(partial).toMatchObject({ amount: '1000', discount: '' })
        expect(changePaymentValue(partial, 'paidAt', '2026-12-20', 3000, terms)).toMatchObject({ amount: '1000', discount: '' })
    })

    it('WHEN switching to "without Skonto" and back THEN full rest and offer alternate', () => {
        const start = initialPaymentValues('2026-12-19', 3000, terms)
        const without = withSkonto(start, 3000, terms, false)
        expect(without).toMatchObject({ amount: '3000,00', discount: '' })
        expect(withSkonto(without, 3000, terms, true)).toMatchObject({ amount: '2940,00', discount: '60,00' })
    })

    it('rounds the Skonto half up to cents like the backend', () => {
        expect(skontoState('2026-12-19', 100.5, { ...terms, total: 100.5, skontoPercent: 3 })).toMatchObject({
            kind: 'offer',
            discount: 3.02,
            pay: 97.48,
        })
    })
})
