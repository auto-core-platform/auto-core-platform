import * as React from 'react'
import { Star } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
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

export function AddToDashboardButton({ source }: AddToDashboardButtonProps) {
  const { t } = useTranslation('common')
  const location = useLocation()
  const [open, setOpen] = React.useState(false)
  // The list is only needed for the duplicate hint, so it is requested once the dialog is open.
  const { widgets, addWidget } = useDashboardWidgets({ load: open })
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
          {/* On a phone the toolbar actions are icon buttons in one row; the text stays as the accessible name. */}
          <RegistryActionButton
            action={action}
            record={record}
            runContext={runContext}
            access={access}
            icon={Star}
            iconClassName="mr-0"
            labelClassName="max-md:sr-only"
            size="sm"
            className="gap-2 max-md:size-11 max-md:px-0"
          />
        </span>
      </TooltipHint>

      <DashboardWidgetDialog
        open={open}
        onOpenChange={setOpen}
        source={source}
        href={href}
        existingWidgets={widgets}
        onSubmit={(values) => {
          addWidget({
            ...values,
            sourceKey: source.sourceKey,
            sourceLabel: t(source.labelKey),
            href,
          })
          toast.success(t('dashboard.widgetAdded'))
          setOpen(false)
        }}
      />
    </>
  )
}
