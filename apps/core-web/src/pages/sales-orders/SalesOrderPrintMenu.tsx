import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { SalesOrder } from '@/api/types'
import { QrCode } from '@/components/QrCode'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { executeEntityAction } from '@/features/actions/entity-action'
import { createSalesOrderPrintActions } from '@/features/actions/sales-order-print-actions'

/** QR code of the order's scanner number, read by the warehouse scanner (ADR-0044 section 10). */
function ScannerCode({ value }: { value: string }) {
  const { t } = useTranslation('sales')
  return (
    <div data-testid="sales-order-barcode">
      <DropdownMenuLabel>{t('orders.detail.scannerCode')}</DropdownMenuLabel>
      <div className="flex items-center gap-3 px-2 pb-2">
        <QrCode value={value} label={value} className="h-24 w-24 rounded-sm" />
        <div className="min-w-0 break-all font-mono text-xs">{value}</div>
      </div>
    </div>
  )
}

/** Scanners read umlauts differently, so only a plain number gets a code. */
const scannable = (number: string | null | undefined) => (number && /^[ -~]+$/.test(number) ? number : null)

/** The documents this order can print now and its scanner code; hidden when there is neither. */
export function SalesOrderPrintMenu({ order }: { order: SalesOrder }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const actions = useMemo(() => createSalesOrderPrintActions(t), [t])
  const printable = actions.filter((action) => action.isAllowed(access) && action.isEnabled(order))
  const code = scannable(order.scanner_number)
  if (printable.length === 0 && !code) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="gap-2 max-sm:min-h-11" data-action-exempt="ui-state">
          <FileText className="h-4 w-4" aria-hidden="true" />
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
        {printable.length > 0 && code ? <DropdownMenuSeparator /> : null}
        {code ? <ScannerCode value={code} /> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
