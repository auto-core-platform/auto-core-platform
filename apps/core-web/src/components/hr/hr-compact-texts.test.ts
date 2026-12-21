import { describe, expect, it } from 'vitest'

import deHr from '../../../../../locales/de/hr.json'
import enHr from '../../../../../locales/en/hr.json'

/** AUT-2593: explanatory sentences and jargon on the HR pages stay out of the locale files. */
describe('HR compact texts (AUT-2593)', () => {
  for (const [lang, hr] of [['de', deHr], ['en', enHr]] as const) {
    it(`${lang}: the dropped helper sentences and "Mandantenzeit" are gone, the dialog is "Abwesenheit buchen"`, () => {
      const text = JSON.stringify(hr)
      expect(hr.clock).not.toHaveProperty('pageDescription')
      expect(hr.clock).not.toHaveProperty('teamAttendanceHint')
      expect(hr.leave).not.toHaveProperty('pageDescription')
      expect(hr.leave).not.toHaveProperty('myLeaveHint')
      expect(hr.leave).not.toHaveProperty('teamLeaveHint')
      expect(hr.employees.detailSheet).not.toHaveProperty('allowanceHint')
      expect(text).not.toMatch(/Mandantenzeit|Tenant-local month/)
      expect(hr.leave.bookingSheet.bookTitle).toBe(lang === 'de' ? 'Abwesenheit buchen' : 'Book absence')
    })
  }
})
