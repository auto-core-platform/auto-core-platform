import { MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { auditHistoryTarget, createAuditHistoryAction } from '@/features/actions/audit-history-action'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { executeEntityAction } from '@/features/actions/entity-action'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { cn } from '@/lib/utils'
import type { VehicleDetailResponse } from './vehicle-detail-model'

/**
 * Secondary actions behind one "..." button. On phones it holds all of them, so only the primary action takes a
 * full-width row; on wider screens it only holds retiring and deleting (AUT-3642).
 */
export function VehicleMoreMenu({ vehicle }: { vehicle: VehicleDetailResponse }) {
  const { t } = useTranslation('vehicles')
  const { t: tc } = useTranslation('common')
  const access = useAccess()
  const runContext = useRecordActionNavigation()
  const actions = createVehiclePageActions(t)
  const audit = createAuditHistoryAction('vehicle', tc('actions.auditHistory'))
  const runnable = [actions.newEstimate, actions.startService].filter(
    (action) => action.isAllowed(access) && action.isEnabled(vehicle),
  )
  const showAudit = audit.isAllowed(access)
  const lifecycle = [actions.decommission, actions.delete].filter(
    (action) => action.isAllowed(access) && action.isEnabled(vehicle),
  )
  if (runnable.length === 0 && !showAudit && lifecycle.length === 0) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" className={cn('size-11 shrink-0', lifecycle.length === 0 && 'sm:hidden')} aria-label={t('detail.moreActions')} data-action-exempt="ui-state">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {runnable.map((action) => (
          <DropdownMenuItem
            key={action.id}
            data-action-id={action.id}
            className="min-h-11 sm:hidden"
            onSelect={() => executeEntityAction(action, vehicle, runContext)}
          >
            {action.label}
          </DropdownMenuItem>
        ))}
        {showAudit ? (
          <DropdownMenuItem asChild className="min-h-11 sm:hidden">
            <Link to={auditHistoryTarget('vehicle', vehicle.id)} data-action-id={audit.id} data-testid="audit-history-menu-link">
              {audit.label}
            </Link>
          </DropdownMenuItem>
        ) : null}
        {lifecycle.map((action) => (
          <DropdownMenuItem
            key={action.id}
            data-action-id={action.id}
            className="min-h-11"
            onSelect={() => executeEntityAction(action, vehicle, runContext)}
          >
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
