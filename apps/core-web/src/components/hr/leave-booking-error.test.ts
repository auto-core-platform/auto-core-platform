import { afterEach, describe, expect, it } from 'vitest'

import enErrors from '../../../../../locales/en/errors.json'
import { i18n } from '@/lib/i18n'
import { leaveErrorInterpolation } from './leave-booking-error'

const hireError = { status: 400, data: { statusCode: 400, code: 'LEAVE_BEFORE_HIRE_DATE', params: { hiredOn: '2027-01-04' } } }

afterEach(async () => {
  await i18n.changeLanguage('de')
})

describe('leaveErrorInterpolation hire date', () => {
  it('formats the hire date as 04.01.2027 in German', async () => {
    await i18n.changeLanguage('de')
    expect(leaveErrorInterpolation(hireError).hiredOn).toBe('04.01.2027')
  })

  it('formats the hire date in the English format and the message uses it', async () => {
    i18n.addResourceBundle('en', 'errors', enErrors, true, true)
    await i18n.changeLanguage('en')
    const { hiredOn } = leaveErrorInterpolation(hireError)
    expect(hiredOn).toBe('04/01/2027')
    expect(i18n.t('errors:codes.LEAVE_BEFORE_HIRE_DATE', { hiredOn })).toBe('Leave cannot start before the hire date (04/01/2027).')
  })
})
