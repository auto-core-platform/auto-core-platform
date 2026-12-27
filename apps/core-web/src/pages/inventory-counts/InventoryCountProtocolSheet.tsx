import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { InventoryCountProtocol } from '@/api/inventory-counts'
import { buildInventoryProtocolDocument } from './inventory-count-export'

const CELL = 'border border-foreground px-1 py-0.5 text-left align-top'

const printCss = (pageLabel: string) => `
@page { size: A4 landscape; margin: 10mm 10mm 14mm; @bottom-right { content: ${JSON.stringify(`${pageLabel} `)} counter(page) " / " counter(pages); font-size: 9pt; } }
@media print {
  body * { visibility: hidden; }
  #inventory-count-protocol-sheet, #inventory-count-protocol-sheet * { visibility: visible; }
  #inventory-count-protocol-sheet { display: block !important; position: absolute; inset: 0 0 auto 0; width: 100%; background: Canvas; color: CanvasText; }
  #inventory-count-protocol-sheet tr { break-inside: avoid; }
  #inventory-count-protocol-sheet thead { display: table-header-group; }
}
`

function Pairs({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 text-xs">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="font-semibold">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** The stocktake protocol on paper (or saved as PDF from the print dialog): head, every line, sums, signature. */
export function InventoryCountProtocolSheet({ protocol }: { protocol: InventoryCountProtocol }) {
  const { t } = useTranslation('inventory')
  const sheet = buildInventoryProtocolDocument(protocol, t)
  return createPortal(
    <>
      <style>{printCss(t('inventoryCounts.print.page'))}</style>
      <div id="inventory-count-protocol-sheet" className="hidden space-y-3" data-testid="inventory-count-protocol-sheet">
        <h1 className="text-lg font-semibold">
          {sheet.title} {protocol.countNumber}
        </h1>
        <Pairs rows={sheet.head} />
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              {sheet.columns.map((column) => (
                <th key={column} className={CELL}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row) => (
              <tr key={row.id}>
                {row.cells.map((cell, index) => (
                  <td key={sheet.columns[index]} className={CELL}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <Pairs rows={sheet.summary} />
        <p className="border-b border-foreground pb-6 pt-4 text-xs">{t('inventoryCounts.print.signature')}</p>
      </div>
    </>,
    document.body,
  )
}
