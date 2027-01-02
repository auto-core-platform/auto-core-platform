import * as React from 'react'
import { Star } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { getErrorMessage } from '@/api/api-error'
import { useActionAccess } from '@/features/actions/use-action-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createAddCurrentListToDashboardAction } from '@/features/actions/page-control-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { TooltipHint } from '@/components/ui/tooltip'
import { DashboardWidgetDialog } from '@/features/dashboard-widgets/DashboardWidgetDialog'
import { widgetHrefForList } from '@/features/dashboard-widgets/data-source-registry'
import { useDashboardWidgets } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import type { DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'

type AddToDashboardButtonProps = {
  source: DashboardWidgetTableSource
}

/** Only for members who may read the list; without it neither the button nor its Strg+K entry exists. */
export function AddToDashboardButton({ source }: AddToDashboardButtonProps) {
  const access = useAccess()
  return can(access, source.permission) ? <AddToDashboardControl source={source} /> : null
}

function AddToDashboardControl({ source }: AddToDashboardButtonProps) {
  const { t } = useInspectionTranslation('common')
  const location = useLocation()
  const [open, setOpen] = React.useState(false)
  // The list is only needed for the duplicate hint, so it is requested once the dialog is open.
  const { widgets, createWidget } = useDashboardWidgets({ load: open })
  const [pending, setPending] = React.useState(false)
  // Live on purpose: a list writes a new filter or search into its URL with a delay, possibly after the dialog opened.
  const href = widgetHrefForList(source.sourceKey, `${location.pathname}${location.search}`)
  const access = useActionAccess()
  const action = React.useMemo(() => createAddCurrentListToDashboardAction(t), [t])
  const definitions = React.useMemo(() => [action], [action])
  const record = React.useMemo(() => ({ id: source.sourceKey, enabled: true }), [source.sourceKey])
  const run = useStableRun(() => setOpen(true))
  const runContext = React.useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, runContext, access)

  return (
    <>
      <TooltipHint hint={t('dashboard.addToDashboardHint')}>
        <span className="inline-flex">
          <RegistryActionButton
            action={action}
            record={record}
            runContext={runContext}
            access={access}
            icon={Star}
            size="sm"
            className="max-md:min-h-11"
          />
        </span>
      </TooltipHint>

      <DashboardWidgetDialog
        open={open}
        onOpenChange={setOpen}
        source={source}
        href={href}
        existingWidgets={widgets}
        pending={pending}
        onSubmit={(values) => {
          setPending(true)
          createWidget({ ...values, sourceKey: source.sourceKey, sourceLabel: t(source.labelKey), href })
            .then(() => {
              toast.success(t('dashboard.widgetAdded'))
              setOpen(false)
            })
            // The dialog stays open with its inputs.
            .catch((error: unknown) => toast.error(getErrorMessage(error, t('dashboard.widgetSaveFailed'))))
            .finally(() => setPending(false))
        }}
      />
    </>
  )
}
