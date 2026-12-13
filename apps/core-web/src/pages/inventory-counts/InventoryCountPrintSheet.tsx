import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { InventoryCount } from '@/api/inventory-counts'
import { formatIsoDateOnly } from '@/lib/format'
import { groupLinesByLocation } from './inventory-count-logic'

const CELL = 'border border-foreground px-2 py-1 text-left align-top'

const printCss = (pageLabel: string) => `
@page { size: A4; margin: 12mm 12mm 16mm; @bottom-right { content: ${JSON.stringify(`${pageLabel} `)} counter(page) " / " counter(pages); font-size: 9pt; } }
@media print {
  body * { visibility: hidden; }
  #inventory-count-print-sheet, #inventory-count-print-sheet * { visibility: visible; }
  #inventory-count-print-sheet { display: block !important; position: absolute; inset: 0 0 auto 0; width: 100%; background: Canvas; color: CanvasText; }
  #inventory-count-print-sheet tr { break-inside: avoid; }
  #inventory-count-print-sheet thead { display: table-header-group; }
  #inventory-count-print-sheet tr[data-bin-heading] { break-after: avoid; }
}
`

/** Count sheet on paper: effective date in the heading, one row per line, an empty box to write the counted quantity. Expected quantities only without a blind count. */
export function InventoryCountPrintSheet({ count }: { count: InventoryCount }) {
  const { t } = useTranslation('inventory')
  const showExpected = count.lines.every((line) => line.expectedQtySnapshot != null)
  const columns = showExpected ? 4 : 3
  return createPortal(
    <>
      <style>{printCss(t('inventoryCounts.print.page'))}</style>
      <div id="inventory-count-print-sheet" className="hidden space-y-4" data-testid="inventory-count-print-sheet">
        <h1 className="text-xl font-semibold">
          {t('inventoryCounts.print.title', { number: count.countNumber })} · {formatIsoDateOnly(count.effectiveDate)}
        </h1>
        {count.description ? <p className="text-sm">{count.description}</p> : null}
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className={CELL}>{t('inventoryCounts.print.location')}</th>
              <th className={CELL}>{t('inventoryCounts.print.item')}</th>
              {showExpected ? <th className={CELL}>{t('inventoryCounts.detail.expected')}</th> : null}
              <th className={CELL}>{t('inventoryCounts.detail.counted')}</th>
            </tr>
          </thead>
          {groupLinesByLocation(count.lines).map((group) => (
            <tbody key={group.locationCode} data-testid="inventory-count-print-bin">
              <tr data-bin-heading>
                <th colSpan={columns} className={`${CELL} bg-muted`}>
                  {group.locationCode}
                </th>
              </tr>
              {group.lines.map((line) => (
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
          ))}
        </table>
        <div className="flex gap-8 pt-6 text-sm">
          <p className="flex-1 border-b border-foreground pb-6">{t('inventoryCounts.print.counter')}</p>
          <p className="flex-1 border-b border-foreground pb-6">{t('inventoryCounts.print.signature')}</p>
        </div>
      </div>
    </>,
    document.body,
  )
}
