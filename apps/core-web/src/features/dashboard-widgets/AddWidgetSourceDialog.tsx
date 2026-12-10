import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DASHBOARD_SOURCE_CHOICES } from '@/features/dashboard-widgets/default-widget-templates'
import { useDashboardWidgets } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { dashboardWidgetSourcesByKey } from '@/features/dashboard-widgets/sources'
import { defaultBuiltInWidgetTitleKey } from '@/features/dashboard-widgets/widget-display-name'

type AddWidgetSourceDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Source picker of the empty dashboard: one tap adds a list widget of that source without leaving the page. */
export function AddWidgetSourceDialog({ open, onOpenChange }: AddWidgetSourceDialogProps) {
  const { t } = useTranslation('common')
  const { t: tw } = useTranslation('workshop')
  const access = useAccess()
  const { addWidget } = useDashboardWidgets()
  const choices = DASHBOARD_SOURCE_CHOICES.filter((choice) => can(access, choice.permission))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tw('dashboard.pickSourceTitle')}</DialogTitle>
          <DialogDescription className="sr-only">{tw('dashboard.pickSourceDescription')}</DialogDescription>
        </DialogHeader>
        {choices.length === 0 ? (
          <p className="text-sm text-muted-foreground">{tw('dashboard.pickSourceEmpty')}</p>
        ) : (
          <ul className="grid gap-2">
            {choices.map((choice) => {
              const source = dashboardWidgetSourcesByKey[choice.sourceKey]
              if (!source) return null
              const label = t(source.labelKey)
              return (
                <li key={choice.sourceKey}>
                  <button
                    type="button"
                    className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 w-full justify-start')}
                    onClick={() => {
                      addWidget({
                        name: t(defaultBuiltInWidgetTitleKey('list'), { sourceLabel: label }),
                        sourceKey: choice.sourceKey,
                        sourceLabel: label,
                        href: choice.href,
                        displayType: 'list',
                      })
                      onOpenChange(false)
                    }}
                  >
                    {label}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
