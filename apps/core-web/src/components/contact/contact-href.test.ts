import { describe, expect, it } from 'vitest'
import { contactHref, hasPhoneDigits } from './contact-href'

describe('contactHref', () => {
  it('normalizes a phone number to E.164-style digits without spaces', () => {
    expect(contactHref('phone', ' +43 (660) 123-4567 ')).toBe('tel:+436601234567')
  })

  it('keeps a national number without plus', () => {
    expect(contactHref('phone', '0660 1234567')).toBe('tel:06601234567')
  })

  it('builds a mailto link', () => {
    expect(contactHref('email', ' a@b.test ')).toBe('mailto:a@b.test')
  })
})

describe('hasPhoneDigits', () => {
  it('is false without a digit, so no tel: link is rendered', () => {
    expect(hasPhoneDigits('abc')).toBe(false)
    expect(hasPhoneDigits('+ ()')).toBe(false)
  })

  it('is true for a number', () => {
    expect(hasPhoneDigits('+43 664 1234567')).toBe(true)
  })
})
