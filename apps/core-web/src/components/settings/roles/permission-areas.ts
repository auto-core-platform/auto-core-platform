import type { TFunction } from 'i18next'

import type { PermissionId } from '@/access/access'
import permissionLabels from '@/access/permission-labels.generated.json'
import { localeCompareDisplay, normalizeForSearch } from '@/lib/format'

/** The areas of the catalogue, in the order the editor shows them. */
export const PERMISSION_AREAS = [
  'workshop',
  'warehouse',
  'purchasing',
  'sales',
  'vehicles',
  'billing',
  'finance',
  'staff',
  'administration',
  'general',
] as const

export type PermissionArea = (typeof PERMISSION_AREAS)[number]

/** Every first segment of a permission identifier belongs to one area (a test keeps the map complete). */
export const AREA_OF_PREFIX: Readonly<Record<string, PermissionArea>> = {
  bay: 'workshop',
  inspection: 'workshop',
  inspector_evidence: 'workshop',
  labor: 'workshop',
  loaner: 'workshop',
  mechanic: 'workshop',
  online_booking: 'workshop',
  registration_intake: 'workshop',
  task: 'workshop',
  tyre: 'workshop',
  voice_translation: 'workshop',
  warranty_claim: 'workshop',
  workshop: 'workshop',
  brand: 'warehouse',
  catalog: 'warehouse',
  parts: 'warehouse',
  stock: 'warehouse',
  purchase: 'purchasing',
  vendor: 'purchasing',
  customer: 'sales',
  sales: 'sales',
  vehicle: 'vehicles',
  vehicle_notice: 'vehicles',
  vehicle_order: 'vehicles',
  vehicle_purchase: 'vehicles',
  vehicle_sale: 'vehicles',
  vehicle_stock: 'vehicles',
  bank_reconciliation: 'billing',
  cash_register: 'billing',
  credit_note: 'billing',
  fiscal_receipt: 'billing',
  invoice: 'billing',
  legacy_open_item: 'billing',
  accounting_export: 'finance',
  finance: 'finance',
  margin_rule: 'finance',
  report: 'finance',
  employee: 'staff',
  hr: 'staff',
  api_key: 'administration',
  audit: 'administration',
  custom_field: 'administration',
  document_branding: 'administration',
  import: 'administration',
  legacy_document: 'administration',
  legal_entity: 'administration',
  member: 'administration',
  notification: 'administration',
  role: 'administration',
  settings: 'administration',
  site: 'administration',
  tenant: 'administration',
  agent: 'general',
  decision_shadow_log: 'general',
  search: 'general',
  views: 'general',
}

const LABELS = permissionLabels as unknown as Readonly<Record<string, readonly [string, string]>>

export const ALL_PERMISSION_IDS = Object.keys(LABELS) as PermissionId[]

export function permissionLabel(id: string, language: string): string {
  const label = LABELS[id]
  if (!label) return id
  return language.startsWith('en') ? label[1] : label[0]
}

function areaOf(id: string): PermissionArea {
  return AREA_OF_PREFIX[id.split('.')[0]] ?? 'general'
}

export type PermissionGroup = { area: PermissionArea; ids: string[] }

/** The identifiers by area, each sorted by its label; areas without an entry are left out. */
export function groupByArea(ids: Iterable<string>, language: string, search = ''): PermissionGroup[] {
  const term = normalizeForSearch(search.trim())
  const matching = [...ids].filter(
    (id) => !term || normalizeForSearch(permissionLabel(id, language)).includes(term),
  )
  return PERMISSION_AREAS.map((area) => ({
    area,
    ids: matching
      .filter((id) => areaOf(id) === area)
      .sort((a, b) => localeCompareDisplay(permissionLabel(a, language), permissionLabel(b, language))),
  })).filter((group) => group.ids.length > 0)
}

export function areaName(t: TFunction<'settings'>, area: PermissionArea): string {
  const names: Record<PermissionArea, string> = {
    workshop: t('team.roles.areas.workshop'),
    warehouse: t('team.roles.areas.warehouse'),
    purchasing: t('team.roles.areas.purchasing'),
    sales: t('team.roles.areas.sales'),
    vehicles: t('team.roles.areas.vehicles'),
    billing: t('team.roles.areas.billing'),
    finance: t('team.roles.areas.finance'),
    staff: t('team.roles.areas.staff'),
    administration: t('team.roles.areas.administration'),
    general: t('team.roles.areas.general'),
  }
  return names[area]
}
