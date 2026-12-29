import { useTranslation } from 'react-i18next'
import { QrCode } from '@/components/QrCode'
import { DropdownMenuLabel } from '@/components/ui/dropdown-menu'

/** QR code of the order's scanner number, read by the warehouse scanner (ADR-0044 section 10). Stands in the documents menu. */
export function SalesOrderScannerCode({ value }: { value: string }) {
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
