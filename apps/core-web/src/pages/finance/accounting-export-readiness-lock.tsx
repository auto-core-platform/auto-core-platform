import { createElement, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAdvanceLockDate, useSetClosingDate } from '@/api/useFinance'
import { AccountingExportDraftNotice } from '@/components/finance/accounting-export-draft-notice'
import { createMonthEndActions, type MonthEndRecord } from '@/features/actions/accounting-export-readiness-actions'
import type { EntityActionDefinition } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnlyLocalized, formatIsoDatePartsLocalized, formatMonthName } from '@/lib/format/display'
import { addLocalDays } from '@/lib/format/timezone'
import { newlyLockedRange, previousMonthEnd } from '../settings-finance-lock-date'
import { defaultNewLockDate, reopenedMonths } from '../settings-finance-period-unlock.helpers'

export type PeriodState = 'open' | 'inClosing' | 'locked'

type Lock = {
  legalEntityId: string
  lockDate?: string | null
  /** Last day in closing, only when it is after the lock date. */
  closingDate?: string | null
  /** State of the period chosen on the page, shown above. */
  shownState: PeriodState
}

const isoDay = (date: string | null | undefined) => date?.slice(0, 10) ?? ''

/** Open, in closing or locked: the state of all days up to `dateTo` (AUT-4901). */
export function periodStateUntil(dateTo: string, lockDate: string | null | undefined, closingDate: string | null | undefined): PeriodState {
  if (isoDay(lockDate) >= dateTo) return 'locked'
  return isoDay(closingDate) >= dateTo ? 'inClosing' : 'open'
}

type MonthEndContext = { beginClosing: () => void; closeMonth: () => void; reopenMonth: (reason: string) => void }

/** What the three steps do for the previous month of this company, and the texts of their confirmations. */
function useMonthEnd({ legalEntityId, lockDate, closingDate }: Lock) {
  const { t, i18n } = useTranslation('finance')
  const language = i18n.language
  const lock = useAdvanceLockDate(legalEntityId)
  const closing = useSetClosingDate(legalEntityId)
  const { mutate: advanceLock } = lock
  const { mutate: setClosing } = closing
  const monthEnd = previousMonthEnd()
  const month = formatIsoDatePartsLocalized(monthEnd, language, { month: 'long', year: 'numeric' })
  const storedLockDate = isoDay(lockDate)
  const closingUntil = isoDay(closingDate)

  const record = useMemo<MonthEndRecord>(
    () => ({
      month,
      monthName: formatMonthName(monthEnd, language),
      nextMonthName: formatMonthName(addLocalDays(monthEnd, 1), language),
      lockDateLabel: formatIsoDateOnlyLocalized(monthEnd, language),
      // Without a lock date every earlier month opens too; the last one stands for them.
      reopened: closingUntil && reopenedMonths(closingUntil, storedLockDate || defaultNewLockDate(closingUntil), language),
      // The same draft hint as at the lock date in the settings (AUT-2894).
      details: createElement(AccountingExportDraftNotice, { legalEntityId, ...newlyLockedRange(storedLockDate, monthEnd) }),
    }),
    [month, monthEnd, language, legalEntityId, storedLockDate, closingUntil],
  )
  const context = useMemo<MonthEndContext>(() => {
    const report = (text: string) => ({
      onSuccess: () => toast.success(text),
      onError: (error: unknown) => toast.error(getErrorMessage(error)),
    })
    return {
      beginClosing: () => setClosing({ closingDate: monthEnd }, report(t('accountingExportReadiness.monthEnd.begin.done', { month }))),
      closeMonth: () => advanceLock(monthEnd, report(t('accountingExportReadiness.monthEnd.lock.done', { month }))),
      reopenMonth: (reason) =>
        setClosing({ closingDate: null, reason }, report(t('accountingExportReadiness.monthEnd.reopen.done', { months: record.reopened }))),
    }
  }, [setClosing, advanceLock, monthEnd, month, record.reopened, t])

  return {
    month,
    record,
    context,
    state: periodStateUntil(monthEnd, lockDate, closingDate),
    isPending: lock.isPending || closing.isPending,
    hasClosing: closingUntil !== '',
  }
}

/** The next step of the previous month as main action, the other possible steps below it. */
function MonthEndButtons({ monthEnd }: { monthEnd: ReturnType<typeof useMonthEnd> }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const { state, hasClosing, record, context, isPending } = monthEnd
  const actions = useMemo(() => {
    const { begin, lock, reopen } = createMonthEndActions(t)
    const steps: EntityActionDefinition<MonthEndRecord, MonthEndContext>[] =
      state === 'locked' ? [] : state === 'inClosing' ? [lock] : [begin, lock]
    return hasClosing ? [...steps, reopen] : steps
  }, [t, state, hasClosing])
  usePublishPageActions(actions, record, context, access)

  return actions.map((action, index) => (
    <RegistryActionButton
      key={action.id}
      className="h-auto min-h-11 w-full whitespace-normal px-2 sm:px-4"
      variant={index === 0 && state !== 'locked' ? 'default' : 'outline'}
      action={action}
      label={action.label}
      record={record}
      runContext={context}
      access={access}
      disabled={isPending}
      showIcon={false}
    />
  ))
}

/** Lock card actions: the steps of the previous month, the lock date settings, or who can do it (AUT-2891, AUT-4901). */
export function ReadinessLockActions(props: Lock) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const monthEnd = useMonthEnd(props)
  const canAdvance = can(access, 'finance.lock_date.advance')
  const canEditSettings = can(access, 'finance.settings.update')
  // The buttons are about the previous month, which need not be the period chosen on the page.
  const otherState = monthEnd.state !== props.shownState
  const showMonth = otherState || (canAdvance && monthEnd.state !== 'locked')

  return (
    <div className="flex flex-col items-start gap-2">
      {showMonth ? (
        <p className="font-medium text-foreground" data-testid="month-end-state">
          {otherState
            ? t('accountingExportReadiness.monthEnd.monthState', {
                month: monthEnd.month,
                state: t(`accountingExportReadiness.monthEnd.state.${monthEnd.state}`),
              })
            : monthEnd.month}
        </p>
      ) : null}
      {canAdvance ? <MonthEndButtons monthEnd={monthEnd} /> : null}
      {canEditSettings ? (
        <Link
          to={`${APP_ROUTE_PATHS.settings}/finance?legalEntityId=${encodeURIComponent(props.legalEntityId)}`}
          className="inline-flex min-h-11 items-center text-foreground underline underline-offset-4 sm:min-h-0 sm:pointer-coarse:min-h-11"
        >
          {t('accountingExportReadiness.lockSettingsLink')}
        </Link>
      ) : null}
      {!canAdvance && !canEditSettings ? <p>{t('accountingExportReadiness.askOwnerOrAdmin')}</p> : null}
    </div>
  )
}
