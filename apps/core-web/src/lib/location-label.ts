import { i18n } from '@/lib/i18n/init-i18n'

const SYSTEM_TRANSIT_CODE = 'TRANSIT'

/** "CODE — Name"; the system transit location is shown by its translated display name, not the stored name. */
export function formatLocationLabel(code: string, name: string): string {
  const displayName = code === SYSTEM_TRANSIT_CODE ? i18n.t('inventory:shared.transitLocationName') : name
  return i18n.t('inventory:shared.locationCodeName', { code, name: displayName })
}
