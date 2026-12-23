import { MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import type { TyreSet } from '@/api/tyre-storage'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { executeEntityAction } from '@/features/actions/entity-action'
import type { TyreSetDetailActionContext, TyreSetDetailActionDefinition } from '@/features/actions/tyre-set-row-actions'

/** Rare, destructive actions of a set sit behind "Mehr", away from the daily buttons (AUT-4168). */
export function TyreSetMoreMenu({ action, tyreSet, context, access }: {
  action: TyreSetDetailActionDefinition
  tyreSet: TyreSet
  context: TyreSetDetailActionContext
  access: Access
}) {
  const { t } = useTranslation('inventory')
  if (!action.isAllowed(access) || !action.isEnabled(tyreSet)) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="min-h-11" data-action-exempt="ui-state">
          <MoreHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('tyreStorage.disposal.more')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem data-action-id={action.id} className="min-h-11 text-destructive focus:text-destructive"
          onSelect={() => executeEntityAction(action, tyreSet, context)}>
          {action.label}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
