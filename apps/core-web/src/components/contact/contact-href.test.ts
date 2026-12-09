import { describe, expect, it } from 'vitest'
import { contactHref } from './contact-href'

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
