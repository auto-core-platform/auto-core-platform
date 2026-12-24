import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { MAX_WIDGETS } from '@/features/dashboard-widgets/use-dashboard-widgets'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

type DashboardWidgetSubmitProps = {
  /** Widgets already on the dashboard; 0 when nothing is added (edit). */
  widgetCount: number
  pending: boolean
  /** The submit button, given the props that block it. */
  children: (blocked: { disabled: boolean; 'aria-describedby': string | undefined }) => React.ReactNode
}

const REASON_ID = 'dashboard-widget-submit-reason'

/** Submit button of the widget dialog: at the widget limit it says so, with the way to the dashboard. */
export function DashboardWidgetSubmit({ widgetCount, pending, children }: DashboardWidgetSubmitProps) {
  const { t } = useTranslation('common')
  const full = widgetCount >= MAX_WIDGETS
  const limitReason = full ? t('dashboard.widgetLimitReached', { current: widgetCount, max: MAX_WIDGETS }) : null
  const reason = pending ? t('dashboard.widgetSaving') : limitReason

  return (
    <div className="flex flex-col gap-1 sm:items-end">
      {children({ disabled: Boolean(reason), 'aria-describedby': disabledReasonDescribedBy(REASON_ID, reason) })}
      <DisabledReason id={REASON_ID} reason={reason} />
      {full ? (
        <Link to={APP_ROUTE_PATHS.dashboard} className="inline-flex min-h-11 items-center justify-center text-sm font-medium underline underline-offset-2">
          {t('dashboard.widgetDuplicateLink')}
        </Link>
      ) : null}
    </div>
  )
}
