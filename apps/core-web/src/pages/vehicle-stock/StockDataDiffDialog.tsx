import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { getErrorBody, getErrorCode } from '@/lib/error-utils'

const STOCK_DATA_DIFFERS_CODE = 'VEHICLE_PURCHASE_STOCK_DATA_DIFFERS'

export type StockDataDiff = { field: 'year' | 'make' | 'model'; current: string; incoming: string }

/** Reads the differing fields from a "known vehicle differs" receive error; null for any other error. */
export function readStockDataDiffs(error: unknown): StockDataDiff[] | null {
  if (getErrorCode(error) !== STOCK_DATA_DIFFERS_CODE) return null
  // The API forwards the allowlisted values as top-level fields (and mirrors them under `params`).
  const body: Record<string, unknown> = { ...getErrorBody(error)?.params, ...getErrorBody(error) }
  const read = (key: string) => (typeof body[key] === 'string' ? body[key] : '')
  const fields = [
    ['year', 'Year'],
    ['make', 'Make'],
    ['model', 'Model'],
  ] as const
  return fields
    .map(([field, suffix]) => ({ field, current: read(`current${suffix}`), incoming: read(`new${suffix}`) }))
    .filter((diff) => diff.current !== diff.incoming)
}

export function StockDataDiffDialog({
  diffs,
  onConfirm,
  onCancel,
}: {
  diffs: StockDataDiff[] | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <AlertDialog open={diffs !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent aria-describedby={undefined} data-testid="stock-data-diff-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('purchase.diff.title')}</AlertDialogTitle>
        </AlertDialogHeader>
        <ul className="space-y-1 text-sm">
          {(diffs ?? []).map((diff) => (
            <li key={diff.field}>
              <span className="text-muted-foreground">{t(`purchase.${diff.field}`)}: </span>
              {t('purchase.diff.change', { current: diff.current, incoming: diff.incoming })}
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('purchase.diff.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="max-sm:min-h-11" onClick={onConfirm}>
            {t('purchase.diff.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
