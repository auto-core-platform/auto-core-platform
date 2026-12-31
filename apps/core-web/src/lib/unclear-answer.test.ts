import { describe, expect, it } from 'vitest'
import { createHttpError } from '@/lib/error-utils'
import { isUnclearAnswer } from './unclear-answer'

const CONCURRENT = 'COLLECTIVE_INVOICE_CONCURRENT'
const refused = (status: number, code?: string) => createHttpError('refused', status, code ? { statusCode: status, code } : undefined)

describe('isUnclearAnswer', () => {
  it.each([
    { name: 'the e-invoice check is not available', error: refused(503, 'E_INVOICE_VALIDATOR_UNAVAILABLE'), first: false, repeated: true },
    { name: 'a 503 without this code', error: refused(503), first: true, repeated: true },
    { name: 'no answer at all', error: new TypeError('Failed to fetch'), first: true, repeated: true },
    { name: 'a conflict that can hide a commit', error: refused(409, CONCURRENT), first: true, repeated: true },
    { name: 'a refusal before the stored result is looked up', error: refused(403), first: false, repeated: true },
    { name: 'a refusal by a business rule', error: refused(422, 'E_INVOICE_FACTS_INCOMPLETE'), first: false, repeated: false },
  ])('$name: unclear at first $first, after an unclear answer $repeated', ({ error, first, repeated }) => {
    expect(isUnclearAnswer(error, false, CONCURRENT)).toBe(first)
    expect(isUnclearAnswer(error, true, CONCURRENT)).toBe(repeated)
  })
})
