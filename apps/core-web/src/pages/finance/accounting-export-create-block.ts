import type { AccountingExportReadinessResponse } from '@/api/useAccountingExportReadiness'
import { exportPeriodIssue } from '@/components/settings/accounting-export-period-issue'
import type { AccountingExportScope } from './accounting-export-links'

export type CreateBlockReason = 'loading' | 'period' | 'profile' | 'noDocuments'

/** First reason "Export erstellen" is disabled, or null. */
export function createBlockReason(
  response: AccountingExportReadinessResponse | undefined,
  scope: AccountingExportScope,
  periodReversed: boolean,
): CreateBlockReason | null {
  if (periodReversed || exportPeriodIssue(scope.dateFrom, scope.dateTo)) return 'period'
  if (!response) return 'loading'
  if (!response.exportProfile.canGenerate) return 'profile'
  return response.summary.exportableCount > 0 ? null : 'noDocuments'
}
