import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { buildWorkshopIntakePrefillHref } from '@/components/global-search/workshop-intake-prefill'
import { canCreateWorkshopEntry } from '@/features/actions/action-role-predicates'

/**
 * Dashboard quick action "Neuer Auftrag" (AUT-2498): a page change to the intake, the same target and the same
 * permission as the Cmd+K entry `createWorkOrder`. Members who may not create work orders do not see it.
 */
export function DashboardNewOrderAction() {
  const { t } = useTranslation('nav')
  const access = useAccess()
  if (!canCreateWorkshopEntry(access)) return null
  return (
    <Button asChild className="min-h-11">
      <Link to={buildWorkshopIntakePrefillHref({})}>
        <Plus aria-hidden="true" />
        {t('globalSearch.quickActions.createWorkOrder.label')}
      </Link>
    </Button>
  )
}
