import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DASHBOARD_SOURCE_CHOICES } from '@/features/dashboard-widgets/default-widget-templates'
import { DashboardWidgetDialog } from '@/features/dashboard-widgets/DashboardWidgetDialog'
import { DuplicateWidgetHint } from '@/features/dashboard-widgets/DashboardWidgetNameField'
import { useDashboardWidgets } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { dashboardWidgetSourcesByKey } from '@/features/dashboard-widgets/sources'
import { useRevealAddedWidget } from '@/features/dashboard-widgets/use-reveal-added-widget'
import { builtInWidgetTitle } from '@/features/dashboard-widgets/widget-display-name'
import { findIdenticalWidget } from '@/features/dashboard-widgets/widget-filter-name'

type AddWidgetSourceDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Source picker of the dashboard: one tap adds a list widget of that source without leaving the page, then shows and
 * focuses it and offers to edit it. It stays mounted while closed, so the toast and the edit dialog outlive the picker.
 */
export function AddWidgetSourceDialog({ open, onOpenChange }: AddWidgetSourceDialogProps) {
  const { t } = useInspectionTranslation('common')
  const { t: tw } = useTranslation('workshop')
  const access = useAccess()
  const { widgets, addWidget, updateWidget } = useDashboardWidgets()
  const added = useRevealAddedWidget(widgets)
  const editSource = added.editing ? dashboardWidgetSourcesByKey[added.editing.sourceKey] : undefined
  const choices = DASHBOARD_SOURCE_CHOICES.filter((choice) => can(access, choice.permission))

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent onCloseAutoFocus={added.onCloseAutoFocus}>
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
                const existing = findIdenticalWidget(widgets, choice.sourceKey, choice.href, { displayType: 'list' })
                return (
                  <li key={choice.sourceKey}>
                    <button
                      type="button"
                      className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 w-full justify-start')}
                      onClick={() => {
                        const id = addWidget({
                          name: builtInWidgetTitle(t, source, 'list'),
                          sourceKey: choice.sourceKey,
                          sourceLabel: label,
                          href: choice.href,
                          displayType: 'list',
                        })
                        added.announce(id)
                        onOpenChange(false)
                      }}
                    >
                      {label}
                    </button>
                    <DuplicateWidgetHint
                      visible={open && Boolean(existing)}
                      onFollow={() => {
                        if (existing) added.revealOnClose(existing.id)
                        onOpenChange(false)
                      }}
                    />
                  </li>
                )
              })}
            </ul>
          )}
        </DialogContent>
      </Dialog>
      {added.editing && editSource ? (
        <DashboardWidgetDialog
          open
          onOpenChange={added.closeEdit}
          source={editSource}
          widget={added.editing}
          onSubmit={(values) => {
            if (added.editing) updateWidget(added.editing.id, values)
            toast.success(t('dashboard.widgetUpdated'))
            added.closeEdit()
          }}
        />
      ) : null}
    </>
  )
}
