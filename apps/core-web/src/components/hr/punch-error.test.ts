import { describe, expect, it } from 'vitest'

import { getErrorMessage } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { getPunchErrorMessage } from './punch-error'

describe('getPunchErrorMessage', () => {
  it('says nothing was clocked when the request never reached the server', async () => {
    await i18n.changeLanguage('de')
    expect(getPunchErrorMessage(new TypeError('Failed to fetch'), 'fallback')).toBe('Kein Netz. Nicht gestempelt, bitte erneut tippen.')
  })

  it('keeps the server-error copy for other failures', () => {
    const error = Object.assign(new Error('x'), { status: 409 })
    expect(getPunchErrorMessage(error, 'fallback')).toBe(getErrorMessage(error, 'fallback'))
  })
})
