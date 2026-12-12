import * as React from 'react'
import { Star } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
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

  return (
    <>
      <TooltipHint hint={t('dashboard.addToDashboardHint')}>
        <Button variant="outline" size="sm" onClick={() => setOpen(true)} className="gap-2 max-md:size-11 max-md:px-0">
          <Star className="h-4 w-4" />
          {/* On a phone the toolbar actions are icon buttons in one row; the text stays as the accessible name. */}
          <span className="max-md:sr-only">{t('dashboard.addToDashboard')}</span>
        </Button>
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
