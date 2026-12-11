import { describe, expect, it } from 'vitest'
import { buildContactsPayload, toTelHref } from './vendor-contact-details'

describe('vendor contact details', () => {
  it('builds a tel target without spaces and dashes', () => {
    expect(toTelHref('+43 (1) 234-567')).toBe('tel:+431234567')
  })

  it('drops rows without a name and blank optional fields', () => {
    const payload = buildContactsPayload(' a@b.at ', '  ', [
      { name: ' Huber ', role: ' ', phone: '+43 1', email: '' },
      { name: '  ', role: 'x', phone: null, email: null },
    ])
    expect(payload).toEqual({
      email: 'a@b.at',
      phone: null,
      contacts: [{ name: 'Huber', role: null, phone: '+43 1', email: null }],
    })
  })
})
