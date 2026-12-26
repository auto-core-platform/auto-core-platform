import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { AccountingExportReadinessResponse } from '@/api/useAccountingExportReadiness'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import type { BackfillTarget } from './accounting-allocation-backfill-dialog'
import { backfillTargetOf } from './accounting-export-readiness-columns'

/**
 * Invoice whose missing accounts are being added. The Cmd+K link takes the first
 * such invoice of the shown page.
 */
export function useAllocationBackfillTarget(response: AccountingExportReadinessResponse | undefined) {
  const { t } = useTranslation('finance')
  const [target, setTarget] = useState<BackfillTarget | null>(null)
  useActionParamDispatch(
    useCallback(
      (actionId: string) => {
        if (actionId !== ENTITY_ACTION_IDS.accountingExportReadinessBackfillAccount || !response) return false
        const first = response.data.find((document) => document.blockers.some((blocker) => blocker.lines?.length))
        const blocker = first?.blockers.find((entry) => entry.lines?.length)
        if (first && blocker) setTarget(backfillTargetOf(first, blocker))
        else toast.info(t('accountingExportReadiness.missingAccount.noneOnPage'))
        return true
      },
      [response, t],
    ),
  )
  return { target, open: setTarget, close: useCallback(() => setTarget(null), []) }
}
