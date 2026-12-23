import { beforeAll, describe, expect, it } from 'vitest'
import { PublicBookingError } from '@/api/public-online-booking'
import { i18n } from '@/lib/i18n'
import { submitFailure, validationErrors } from './booking-errors'

beforeAll(async () => {
  await i18n.changeLanguage('de')
})

const rejected = (issues: { field: string; code: string }[]) =>
  new PublicBookingError(400, 'VALIDATION_FAILED', issues)

describe('validationErrors', () => {
  it('gives every failed field its own text', () => {
    expect(validationErrors(['name', 'phone'])).toEqual({
      name: 'Bitte Namen angeben.',
      phone: 'Bitte gültige Telefonnummer angeben.',
    })
  })
})

describe('submitFailure', () => {
  it('puts the fields of a 400 at the form fields, without a general message', () => {
    expect(
      submitFailure(
        rejected([
          { field: 'phone', code: 'invalid_phone' },
          { field: 'customerName', code: 'blank' },
        ]),
      ),
    ).toEqual({
      fields: { phone: 'Bitte eine gültige Telefonnummer eingeben.', name: 'Pflichtfeld.' },
      general: null,
    })
  })

  it('falls back to a generic field text for an unknown issue code', () => {
    expect(submitFailure(rejected([{ field: 'plate', code: 'something_new' }])).fields).toEqual({
      plate: 'Bitte Eingabe prüfen.',
    })
  })

  it('keeps the general message when no named field is on the form', () => {
    const failure = submitFailure(rejected([{ field: 'altcha', code: 'blank' }]))
    expect(failure.fields).toEqual({})
    expect(failure.general).toBeTruthy()
  })

  it('keeps the general message for a failure that is not a rejected field', () => {
    expect(submitFailure(new Error('altcha')).general).toBe('Das hat nicht geklappt. Bitte erneut versuchen.')
  })
})
