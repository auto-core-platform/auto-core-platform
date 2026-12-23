import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MoreHorizontal, Plus, RotateCcw } from 'lucide-react'

import type { Access } from '@/access/access'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { useResetWidgets } from '@/features/dashboard-widgets/use-reset-widgets'

/** Always above the widgets: add one, or (in the menu) go back to the role's standard view. */
export function DashboardWidgetsToolbar({ access, onAdd }: { access: Access; onAdd: () => void }) {
  const { t: tw } = useTranslation('workshop')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const reset = useResetWidgets(access)
  // Cmd+K "Auf Standard zurücksetzen" opens the question through `?action=`.
  useActionParamOpen(ENTITY_ACTION_IDS.dashboardResetWidgets, () => setConfirmOpen(true))

  return (
    <div className="flex items-center justify-end gap-2">
      <Button className="min-h-11 gap-2" data-action-id={ENTITY_ACTION_IDS.dashboardAddWidget} onClick={onAdd}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        {tw('dashboard.addWidget')}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="size-11" aria-label={tw('dashboard.widgetOptionsAria')}>
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            className="min-h-11 gap-2"
            data-action-id={ENTITY_ACTION_IDS.dashboardResetWidgets}
            onSelect={() => setConfirmOpen(true)}
          >
            <RotateCcw className="h-4 w-4" />
            {tw('dashboard.resetWidgets')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Without known permissions there are no templates to put back. */}
      <AlertDialog open={confirmOpen && access.ready} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tw('dashboard.resetWidgetsTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{tw('dashboard.resetWidgetsDescription')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{tw('dashboard.resetWidgetsCancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              data-action-id={ENTITY_ACTION_IDS.dashboardResetWidgets}
              onClick={() => void reset()}
            >
              {tw('dashboard.resetWidgetsConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
