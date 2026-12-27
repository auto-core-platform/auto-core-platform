import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Printer } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { SalesOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { executeEntityAction } from '@/features/actions/entity-action'
import { createSalesOrderPrintActions } from '@/features/actions/sales-order-print-actions'

/** "Drucken": the documents this order can print now; hidden when there is none. */
export function SalesOrderPrintMenu({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const actions = useMemo(() => createSalesOrderPrintActions(t), [t])
  const printable = actions.filter((action) => action.isAllowed(access) && action.isEnabled(order))
  if (printable.length === 0) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="lg" className="gap-2 max-sm:min-h-11" data-action-exempt="ui-state">
          <Printer className="h-4 w-4" aria-hidden="true" />
          {t('orders.detail.print.menu')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {printable.map((action) => (
          <DropdownMenuItem
            key={action.id}
            data-action-id={action.id}
            className="min-h-11"
            onSelect={() => executeEntityAction(action, order, undefined)}
          >
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
