import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { InventoryCount } from '@/api/inventory-counts'
import { formatIsoDateOnly } from '@/lib/format'

const CELL = 'border border-foreground px-2 py-1 text-left align-top'

const PRINT_CSS = `
@page { size: A4; margin: 0; }
@media print {
  body * { visibility: hidden; }
  #inventory-count-print-sheet, #inventory-count-print-sheet * { visibility: visible; }
  #inventory-count-print-sheet { display: block !important; position: absolute; inset: 0 0 auto 0; width: 100%; padding: 12mm; background: Canvas; color: CanvasText; }
  #inventory-count-print-sheet tr { break-inside: avoid; }
}
`

/** Count sheet on paper: effective date in the heading, one row per line, an empty box to write the counted quantity. Expected quantities only without a blind count. */
export function InventoryCountPrintSheet({ count }: { count: InventoryCount }) {
  const { t } = useTranslation('inventory')
  const showExpected = count.lines.every((line) => line.expectedQtySnapshot != null)
  return createPortal(
    <>
      <style>{PRINT_CSS}</style>
      <div id="inventory-count-print-sheet" className="hidden space-y-4" data-testid="inventory-count-print-sheet">
        <h1 className="text-xl font-semibold">
          {t('inventoryCounts.print.title', { number: count.countNumber })} · {formatIsoDateOnly(count.effectiveDate)}
        </h1>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className={CELL}>{t('inventoryCounts.print.location')}</th>
              <th className={CELL}>{t('inventoryCounts.print.item')}</th>
              {showExpected ? <th className={CELL}>{t('inventoryCounts.detail.expected')}</th> : null}
              <th className={CELL}>{t('inventoryCounts.detail.counted')}</th>
            </tr>
          </thead>
          <tbody>
            {count.lines.map((line) => (
              <tr key={line.id}>
                <td className={CELL}>{line.locationCode}</td>
                <td className={CELL}>
                  {line.sku} {line.itemName}
                </td>
                {showExpected ? <td className={CELL}>{line.expectedQtySnapshot}</td> : null}
                <td className={`${CELL} w-32`}>{'\u00A0'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>,
    document.body,
  )
}
