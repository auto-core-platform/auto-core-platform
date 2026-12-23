import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { AccountingExportReadinessResponse } from '@/api/useAccountingExportReadiness'
import { guardDateSave } from '@/components/ui/date-guard'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { createAccountingExportCreateAction } from '@/features/actions/accounting-export-readiness-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { createBlockReason, type CreateBlockReason } from './accounting-export-create-block'
import type { AccountingExportScope } from './accounting-export-links'
import { AccountingExportRunDialog } from './AccountingExportRunDialog'

const REASON_ID = 'accounting-export-create-reason'
// The dialog reuses the export texts of the settings namespace.
const DIALOG_NAMESPACES = ['settings'] as const

function useReasonText(reason: CreateBlockReason | null): string | null {
  const { t } = useTranslation('finance')
  switch (reason) {
    case 'period':
      return t('accountingExportReadiness.createReason.period')
    case 'profile':
      return t('accountingExportReadiness.createReason.profile')
    case 'noDocuments':
      return t('accountingExportReadiness.createReason.noDocuments')
    default:
      return null
  }
}

/** Primary "create export" action of the readiness page; also runs the Cmd+K `?action=` link. */
export function AccountingExportCreateAction({
  response,
  scope,
  entityName,
  periodReversed = false,
}: {
  response: AccountingExportReadinessResponse | undefined
  scope: AccountingExportScope
  entityName?: string
  periodReversed?: boolean
}) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const action = createAccountingExportCreateAction(t)
  const [open, setOpen] = useState(false)
  const texts = useLazyNamespaceBundleReady(DIALOG_NAMESPACES)
  const reason = createBlockReason(response, scope, periodReversed)
  const reasonText = useReasonText(reason)
  // A date text that is no date keeps the previous period: do not export that one (AUT-3256).
  const createExport = guardDateSave(() => setOpen(true))

  useActionParamDispatch((actionId) => {
    if (actionId !== action.id) return false
    // Wait for the readiness data before deciding whether the export can run.
    if (reason === 'loading' || !access.ready) return false
    if (!reason && action.isAllowed(access)) createExport()
    return true
  })

  if (!action.isAllowed(access)) return null
  return (
    <div className="flex flex-col gap-1 max-sm:w-full">
      <RegistryActionButton
        action={action}
        record={{ exportable: !reason }}
        runContext={{ createExport }}
        access={access}
        variant="default"
        className="min-h-11"
        showIcon={false}
        whenUnavailable="disable"
        aria-describedby={disabledReasonDescribedBy(REASON_ID, reasonText)}
      />
      <DisabledReason id={REASON_ID} reason={reasonText} />
      {open && texts.status !== 'loading' ? <AccountingExportRunDialog scope={scope} entityName={entityName} onClose={() => setOpen(false)} /> : null}
    </div>
  )
}
