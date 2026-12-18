import { i18n } from '@/lib/i18n/init-i18n'

const SYSTEM_TRANSIT_CODE = 'TRANSIT'

/** Display name of a location; the system transit location uses its translated name. */
export function locationDisplayName(code: string, name: string): string {
  return code === SYSTEM_TRANSIT_CODE ? i18n.t('inventory:shared.transitLocationName') : name
}

/** "CODE — Name"; the system transit location is shown by its translated display name, not the stored name. */
export function formatLocationLabel(code: string, name: string): string {
  return i18n.t('inventory:shared.locationCodeName', { code, name: locationDisplayName(code, name) })
}

/** True when the name already contains the code as a whole token, so showing both would repeat it. */
export function nameContainsCode(name: string, code: string): boolean {
  const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(name)
}
