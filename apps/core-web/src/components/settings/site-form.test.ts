import { describe, expect, it } from 'vitest'

import {
  emptySiteForm,
  missingSiteFields,
  siteToForm,
  toCreatePayload,
  toUpdatePayload,
} from '@/components/settings/site-form'

describe('site form', () => {
  it('starts with the time zone and holiday country of the legal entity country', () => {
    expect(emptySiteForm('le-1', 'DE')).toMatchObject({ timezone: 'Europe/Berlin', holidayCountryIso: 'DE' })
    expect(emptySiteForm('le-1')).toMatchObject({ timezone: 'Europe/Vienna', holidayCountryIso: 'AT' })
  })

  it('requires name, code and legal entity on create but only a name on edit', () => {
    expect(missingSiteFields(emptySiteForm('le-1'), false)).toEqual(['code', 'name'])
    expect(missingSiteFields(emptySiteForm(), false)).toEqual(['legalEntityId', 'code', 'name'])
    expect(missingSiteFields({ ...emptySiteForm('le-1'), code: 'A', name: 'B' }, false)).toEqual([])
    expect(missingSiteFields({ ...emptySiteForm(), name: 'B' }, true)).toEqual([])
    expect(missingSiteFields(emptySiteForm(), true)).toEqual(['name'])
  })

  it('omits empty optional fields on create', () => {
    const payload = toCreatePayload({ ...emptySiteForm('le-1'), code: ' GRZ ', name: ' Graz ' })
    expect(payload).toMatchObject({ code: 'GRZ', name: 'Graz', addressStreet: undefined, holidaySubdivisionCode: undefined })
  })

  it('sends empty strings on update so the server clears the values', () => {
    const form = siteToForm({
      id: 's',
      tenant_id: 't',
      legal_entity_id: 'le-1',
      code: 'A',
      name: 'Alt',
      is_active: true,
      holiday_subdivision_code: 'AT-6',
    })
    expect(toUpdatePayload('s', { ...form, holidaySubdivisionCode: '' })).toMatchObject({
      holidaySubdivisionCode: '',
      addressStreet: '',
    })
  })

  it('sends the parts pickup period only as whole days from 1 to 365 (AUT-4512)', () => {
    const form = emptySiteForm('le-1')
    expect(form.partsPickupReminderDays).toBe('14')
    expect(toUpdatePayload('s', { ...form, partsPickupReminderDays: '21' }).partsPickupReminderDays).toBe(21)
    for (const invalid of ['', '0', '2.5', '400']) {
      expect(toUpdatePayload('s', { ...form, partsPickupReminderDays: invalid }).partsPickupReminderDays).toBeUndefined()
    }
  })
})
