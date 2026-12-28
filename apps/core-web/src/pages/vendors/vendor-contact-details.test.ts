import { describe, expect, it } from 'vitest'
import { toTelHref } from './vendor-contact-details'
import { buildContactsPayload, mergeContactRows } from './vendor-contacts-draft'

describe('vendor contact details', () => {
  it('builds a tel target without spaces and dashes', () => {
    expect(toTelHref('+43 (1) 234-567')).toBe('tel:+431234567')
  })

  it('drops only completely blank rows and blank optional fields', () => {
    const payload = buildContactsPayload(' a@b.at ', '  ', [
      { name: ' Huber ', role: ' ', phone: '+43 1', email: '' },
      { name: '  ', role: ' Bestellannahme ', phone: '+43 2', email: null },
      { name: ' ', role: '', phone: null, email: ' ' },
    ])
    expect(payload).toEqual({
      email: 'a@b.at',
      phone: null,
      contacts: [
        { name: 'Huber', role: null, phone: '+43 1', email: null },
        { name: '', role: 'Bestellannahme', phone: '+43 2', email: null },
      ],
    })
  })
})

describe('mergeContactRows (AUT-3701)', () => {
  const row = (name: string, phone: string | null = null) => ({ name, role: null, phone, email: null })

  it('WHEN two people each add a contact THEN both stay', () => {
    expect(mergeContactRows([row('A')], [row('A'), row('Mine')], [row('A'), row('Theirs')])).toEqual([
      row('A'),
      row('Theirs'),
      row('Mine'),
    ])
  })

  it('WHEN a row was removed or edited here THEN the merge keeps that and the other additions', () => {
    expect(
      mergeContactRows([row('A'), row('B')], [row('B', '1')], [row('A'), row('B'), row('Theirs')]),
    ).toEqual([row('Theirs'), row('B', '1')])
  })

  it('WHEN both added the same contact THEN it is listed once', () => {
    expect(mergeContactRows([], [row('Same')], [row('Same')])).toEqual([row('Same')])
  })
})
