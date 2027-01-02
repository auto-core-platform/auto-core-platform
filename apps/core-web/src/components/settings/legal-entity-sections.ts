import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

export const LEGAL_ENTITY_SECTIONS = ['invoice-data', 'shop-supplies', 'standard-fees', 'accounting', 'branding', 'loaner-terms', 'repair-order'] as const
export type LegalEntitySection = (typeof LEGAL_ENTITY_SECTIONS)[number]

export const DEFAULT_LEGAL_ENTITY_SECTION: LegalEntitySection = 'invoice-data'

export function parseLegalEntitySection(value: string | undefined): LegalEntitySection {
  return LEGAL_ENTITY_SECTIONS.find((section) => section === value) ?? DEFAULT_LEGAL_ENTITY_SECTION
}

/** `/settings/legal-entities/:id/:section`: selected legal entity and section survive a reload. */
export function getLegalEntityPath(entityId: string, section: LegalEntitySection): string {
  return APP_ROUTE_PATHS.settingsLegalEntitySection
    .replace(':entityId', encodeURIComponent(entityId))
    .replace(':entitySection', section)
}

/** The only place where the accounting profile is edited: Finance → Accounting export. */
export function getAccountingProfileEditPath(entityId: string): string {
  const query = new URLSearchParams({ subtab: 'accounting-export', legalEntityId: entityId })
  return `${APP_ROUTE_PATHS.settings}/finance?${query.toString()}`
}
