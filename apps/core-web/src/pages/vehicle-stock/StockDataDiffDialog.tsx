import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import type { StockDataWarning } from './stock-data-warning'

export function StockDataDiffDialog({
  warning,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  warning: StockDataWarning | null
  confirmLabel?: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <AlertDialog open={warning !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent aria-describedby={undefined} data-testid="stock-data-diff-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('purchase.diff.title')}</AlertDialogTitle>
        </AlertDialogHeader>
        {warning ? <WarningDetails warning={warning} /> : null}
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('purchase.diff.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="max-sm:min-h-11" onClick={onConfirm}>
            {confirmLabel ?? t('purchase.diff.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function WarningDetails({ warning }: { warning: StockDataWarning }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <div className="space-y-2 text-sm">
      {warning.owner ? <p className="font-medium">{t('purchase.diff.owner', warning.owner)}</p> : null}
      <ul className="space-y-1">
        {warning.diffs.map((diff) => (
          <li key={diff.field}>
            <span className="text-muted-foreground">{t(`purchase.${diff.field}`)}: </span>
            {t('purchase.diff.change', { current: diff.current, incoming: diff.incoming })}
          </li>
        ))}
        {warning.keptPlate ? <li>{t('purchase.diff.plateKept', { plate: warning.keptPlate })}</li> : null}
      </ul>
      {warning.openOrders.length > 0 ? (
        <div>
          <p className="text-muted-foreground">{t('purchase.diff.openOrders')}</p>
          <ul>
            {warning.openOrders.map((order) => (
              <li key={order.id}>
                <Link className="inline-flex min-h-11 items-center underline" to={`/workshop/orders/${order.id}`}>
                  {order.number}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
