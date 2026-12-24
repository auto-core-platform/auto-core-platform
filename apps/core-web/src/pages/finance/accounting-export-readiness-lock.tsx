import { createElement, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAdvanceLockDate } from '@/api/useFinance'
import { AccountingExportDraftNotice } from '@/components/finance/accounting-export-draft-notice'
import { createAccountingExportCloseMonthAction } from '@/features/actions/accounting-export-readiness-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnlyLocalized, formatIsoDatePartsLocalized } from '@/lib/format/display'
import { newlyLockedRange, previousMonthEnd } from '../settings-finance-lock-date'

type Lock = { legalEntityId: string; lockDate?: string | null }

/** "Close <previous month>" while that month is still open and the role may move the lock date. */
function CloseMonthButton({ legalEntityId, lockDate }: Lock) {
  const { t, i18n } = useTranslation('finance')
  const access = useAccess()
  const { mutate, isPending } = useAdvanceLockDate(legalEntityId)
  const monthEnd = previousMonthEnd()
  const month = formatIsoDatePartsLocalized(monthEnd, i18n.language, { month: 'long', year: 'numeric' })
  const lockDateLabel = formatIsoDateOnlyLocalized(monthEnd, i18n.language)

  const action = useMemo(() => createAccountingExportCloseMonthAction(t), [t])
  const storedLockDate = lockDate?.slice(0, 10) ?? ''
  // The same draft hint as at the lock date in the settings (AUT-2894).
  const record = useMemo(
    () => ({
      month,
      lockDateLabel,
      details: createElement(AccountingExportDraftNotice, {
        legalEntityId,
        ...newlyLockedRange(storedLockDate, monthEnd),
      }),
    }),
    [month, lockDateLabel, legalEntityId, storedLockDate, monthEnd],
  )
  const context = useMemo(
    () => ({
      closeMonth: () =>
        mutate(monthEnd, {
          onSuccess: () => toast.success(t('accountingExportReadiness.closeMonth.done', { month })),
          onError: (error) => toast.error(getErrorMessage(error)),
        }),
    }),
    [mutate, monthEnd, month, t],
  )
  const isOpen = !storedLockDate || storedLockDate < monthEnd
  const actions = useMemo(() => (isOpen ? [action] : []), [isOpen, action])
  usePublishPageActions(actions, record, context, access)

  if (!isOpen) return null
  return (
    <RegistryActionButton
      className="h-auto min-h-11 w-full whitespace-normal px-2 sm:w-auto sm:px-4"
      action={action}
      record={record}
      runContext={context}
      access={access}
      loading={isPending}
      showIcon={false}
    />
  )
}

/** Lock card actions: close the month, open the lock date settings, or say who can (AUT-2891). */
export function ReadinessLockActions({ legalEntityId, lockDate }: Lock) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const canAdvance = can(access, 'finance.lock_date.advance')
  const canEditSettings = can(access, 'finance.settings.update')

  return (
    <div className="flex flex-col items-start gap-1">
      {canAdvance ? <CloseMonthButton legalEntityId={legalEntityId} lockDate={lockDate} /> : null}
      {canEditSettings ? (
        <Link
          to={`${APP_ROUTE_PATHS.settings}/finance?legalEntityId=${encodeURIComponent(legalEntityId)}`}
          className="inline-flex min-h-11 items-center text-foreground underline underline-offset-4 sm:min-h-0 sm:pointer-coarse:min-h-11"
        >
          {t('accountingExportReadiness.lockSettingsLink')}
        </Link>
      ) : null}
      {!canAdvance && !canEditSettings ? <p>{t('accountingExportReadiness.askOwnerOrAdmin')}</p> : null}
    </div>
  )
}
