import type { TFunction } from 'i18next'

export const RZL_PROFILE_CODE = 'ACP-RZL-AT-EUR-1'

/** Short name of the accounting system a profile code writes for. */
export function exportTargetLabel(
  profileCode: string | null | undefined,
  t: TFunction<'settings'>,
): string {
  switch (profileCode) {
    case RZL_PROFILE_CODE:
      return t('accountingExport.overlap.systems.rzl')
    case 'ACP-BMD-AT-EUR-1':
      return t('accountingExport.overlap.systems.bmd')
    case 'ACP-DATEV-DE-EUR-1':
      return t('accountingExport.overlap.systems.datev')
    default:
      return t('accountingExport.overlap.systems.unknown')
  }
}
