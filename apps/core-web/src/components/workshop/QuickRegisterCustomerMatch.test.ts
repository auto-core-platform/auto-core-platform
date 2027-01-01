import { describe, expect, it } from 'vitest'
import { customerMatchFromError, differingPhone } from './QuickRegisterCustomerMatch'

const conflict = (extra: Record<string, unknown>) => ({
    status: 409,
    data: { code: 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH', ...extra },
})

describe('customerMatchFromError', () => {
    it('reads the candidate from the 409 body', () => {
        expect(
            customerMatchFromError(
                conflict({ candidateCustomerId: 'c-1', candidateName: 'Max Mustermann', candidatePhone: '+43 664 1234567' }),
            ),
        ).toEqual({ id: 'c-1', name: 'Max Mustermann', phone: '+43 664 1234567', emailMatch: false })
    })

    it('flags a match on the typed email', () => {
        expect(customerMatchFromError(conflict({ candidateCustomerId: 'c-1', candidateName: 'Max', candidateEmailMatch: true }))?.emailMatch).toBe(true)
    })

    it('leaves the phone out when the customer has none', () => {
        expect(customerMatchFromError(conflict({ candidateCustomerId: 'c-1', candidateName: 'Max Mustermann' }))?.phone).toBeUndefined()
    })

    it('ignores other errors and incomplete bodies', () => {
        expect(customerMatchFromError({ status: 409, data: { code: 'OTHER' } })).toBeNull()
        expect(customerMatchFromError(conflict({ candidateName: 'Max' }))).toBeNull()
        expect(customerMatchFromError(new Error('boom'))).toBeNull()
    })
})

describe('differingPhone', () => {
    it('is null when nothing typed or it is the same number in another spelling', () => {
        expect(differingPhone(undefined, '+43 664 1234567')).toBeNull()
        expect(differingPhone('  ', '+43 664 1234567')).toBeNull()
        expect(differingPhone('+43 664 1234567', '436641234567')).toBeNull()
        expect(differingPhone('0664 1234567', '+43 664 1234567')).toBeNull()
    })

    it('returns the trimmed typed phone when it differs or the customer has none', () => {
        expect(differingPhone(' 0699 1111111 ', '+43 664 1234567')).toBe('0699 1111111')
        expect(differingPhone('0699 1111111', undefined)).toBe('0699 1111111')
    })
})
