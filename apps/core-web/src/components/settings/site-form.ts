import type { AdminSiteRecord, CreateSitePayload, UpdateSitePayload } from '@/api/site-admin'
import type { HolidayCountry } from '@/components/settings/site-holiday-regions'

export type SiteFormState = {
  legalEntityId: string
  code: string
  name: string
  addressStreet: string
  addressZip: string
  addressCity: string
  timezone: string
  holidayCountryIso: HolidayCountry
  holidaySubdivisionCode: string
}

export const SITE_TIMEZONES = ['Europe/Vienna', 'Europe/Berlin'] as const

export function emptySiteForm(legalEntityId = '', country: HolidayCountry = 'AT'): SiteFormState {
  return {
    legalEntityId,
    code: '',
    name: '',
    addressStreet: '',
    addressZip: '',
    addressCity: '',
    timezone: country === 'DE' ? 'Europe/Berlin' : 'Europe/Vienna',
    holidayCountryIso: country,
    holidaySubdivisionCode: '',
  }
}

export function siteToForm(site: AdminSiteRecord): SiteFormState {
  return {
    legalEntityId: site.legal_entity_id,
    code: site.code,
    name: site.name,
    addressStreet: site.address_street ?? '',
    addressZip: site.address_zip ?? '',
    addressCity: site.address_city ?? '',
    timezone: site.timezone ?? 'Europe/Vienna',
    holidayCountryIso: site.holiday_country_iso === 'DE' ? 'DE' : 'AT',
    holidaySubdivisionCode: site.holiday_subdivision_code ?? '',
  }
}

export type SiteRequiredField = 'legalEntityId' | 'code' | 'name'

/** Required fields still empty (code and legal entity are fixed once the site exists). */
export function missingSiteFields(form: SiteFormState, isEdit: boolean): SiteRequiredField[] {
  const missing: SiteRequiredField[] = []
  if (!isEdit && !form.legalEntityId) missing.push('legalEntityId')
  if (!isEdit && !form.code.trim()) missing.push('code')
  if (!form.name.trim()) missing.push('name')
  return missing
}

function trimmedOrUndefined(value: string) {
  const trimmed = value.trim()
  return trimmed || undefined
}

export function toCreatePayload(form: SiteFormState): CreateSitePayload {
  return {
    legalEntityId: form.legalEntityId,
    code: form.code.trim(),
    name: form.name.trim(),
    addressStreet: trimmedOrUndefined(form.addressStreet),
    addressZip: trimmedOrUndefined(form.addressZip),
    addressCity: trimmedOrUndefined(form.addressCity),
    timezone: form.timezone,
    holidayCountryIso: form.holidayCountryIso,
    holidaySubdivisionCode: trimmedOrUndefined(form.holidaySubdivisionCode),
  }
}

/** Empty address fields and an empty region are sent as '' so the server clears them. */
export function toUpdatePayload(id: string, form: SiteFormState): UpdateSitePayload {
  return {
    id,
    name: form.name.trim(),
    addressStreet: form.addressStreet.trim(),
    addressZip: form.addressZip.trim(),
    addressCity: form.addressCity.trim(),
    timezone: form.timezone,
    holidayCountryIso: form.holidayCountryIso,
    holidaySubdivisionCode: form.holidaySubdivisionCode,
  }
}
