import type { RegistrationIntakeDetail } from '@/api/workshop'
import { normalizeVin } from './vehicle-vin'

type ScanFields = NonNullable<RegistrationIntakeDetail['evidence']>['fields']
type ScanEvidence = ScanFields[string]

export type ScanFieldKey =
  | 'plate' | 'vin' | 'make' | 'model' | 'year' | 'firstRegistration' | 'co2' | 'holder' | 'nationalcode'

/** `kept`: the form already holds something else. `unsaved`: the vehicle form has no field for it. */
export type ScanStatus = 'filled' | 'kept' | 'same' | 'unsaved'

export type ScanRow = { key: ScanFieldKey; value: string; status: ScanStatus; uncertain: boolean }

export type ScanFormPatch = Partial<Record<'plate' | 'vin' | 'make' | 'model' | 'year' | 'national_code', string>>
export type ScanRegulatoryPatch = {
  first_registration_date?: string
  co2_wltp_g_km?: number
  co2_nedc_g_km?: number
}

export type ScanCurrent = {
  plate?: string | null
  vin?: string | null
  make?: string | null
  model?: string | null
  year?: string | null
  national_code?: string | null
  first_registration_date?: string | null
  co2_wltp_g_km?: number | null
  co2_nedc_g_km?: number | null
}

/** Same threshold as the check-in review and the API. */
const LOW_CONFIDENCE = 0.34

const CO2_TARGETS: Record<string, 'co2_wltp_g_km' | 'co2_nedc_g_km'> = {
  WLTP: 'co2_wltp_g_km',
  NEDC: 'co2_nedc_g_km',
}

/** Recognised value and the form field it goes into. */
const FORM_FIELDS = [
  ['plate', 'plate'], ['vin', 'vin'], ['make', 'make'], ['model', 'model'], ['year', 'year'], ['nationalcode', 'national_code'],
] as const

const isEmpty = (value: unknown) => value === null || value === undefined || String(value).trim() === ''

const comparable = (value: unknown) => String(value ?? '').trim().toLowerCase()

function compare(current: unknown, next: string | number): ScanStatus {
  if (isEmpty(current)) return 'filled'
  return comparable(current) === comparable(next) ? 'same' : 'kept'
}

function textOf(evidence: ScanEvidence): string {
  const value = evidence.normalized
  if (value === null || value === undefined) return ''
  return typeof value === 'object' ? `${value.firstName} ${value.lastName}`.trim() : String(value)
}

function rowFor(key: ScanFieldKey, evidence: ScanEvidence, value: string, status: ScanStatus): ScanRow {
  return { key, value, status, uncertain: (evidence.uncertainty ?? 0) > LOW_CONFIDENCE }
}

type ReadField = (key: ScanFieldKey) => { evidence: ScanEvidence; value: string } | null

type ScanPlan = { form: ScanFormPatch; regulatory: ScanRegulatoryPatch; rows: ScanRow[] }

function planFormFields(read: ReadField, current: ScanCurrent, plan: ScanPlan) {
  for (const [key, field] of FORM_FIELDS) {
    const hit = read(key)
    if (!hit) continue
    const value = key === 'vin' ? normalizeVin(hit.value) : hit.value
    const status = compare(current[field], value)
    if (status === 'filled') plan.form[field] = value
    plan.rows.push(rowFor(key, hit.evidence, value, status))
  }
}

function planFirstRegistration(read: ReadField, current: ScanCurrent, plan: ScanPlan) {
  const hit = read('firstRegistration')
  if (!hit) return
  const status = compare(current.first_registration_date, hit.value)
  if (status === 'filled') plan.regulatory.first_registration_date = hit.value
  plan.rows.push(rowFor('firstRegistration', hit.evidence, hit.value, status))
}

function planCo2(read: ReadField, current: ScanCurrent, plan: ScanPlan) {
  const hit = read('co2')
  if (!hit) return
  const target = CO2_TARGETS[hit.evidence.cycle ?? '']
  if (!target) {
    plan.rows.push(rowFor('co2', hit.evidence, `${hit.value} g/km`, 'unsaved'))
    return
  }
  const grams = Number(hit.value)
  const status = compare(current[target], grams)
  if (status === 'filled') plan.regulatory[target] = grams
  plan.rows.push(rowFor('co2', hit.evidence, `${hit.value} g/km ${hit.evidence.cycle}`, status))
}

/**
 * What a read registration certificate changes in the vehicle form: only empty fields are filled, so nothing
 * typed by hand is ever replaced (AUT-3644). Every recognised value gets a row to check before saving.
 */
export function planScanPrefill(fields: ScanFields, current: ScanCurrent): ScanPlan {
  const plan: ScanPlan = { form: {}, regulatory: {}, rows: [] }
  const read: ReadField = (key) => {
    const evidence = fields[key]
    const value = evidence ? textOf(evidence) : ''
    return evidence && value ? { evidence, value } : null
  }
  planFormFields(read, current, plan)
  planFirstRegistration(read, current, plan)
  planCo2(read, current, plan)
  const holder = read('holder')
  if (holder) plan.rows.push(rowFor('holder', holder.evidence, holder.value, 'unsaved'))
  return plan
}
