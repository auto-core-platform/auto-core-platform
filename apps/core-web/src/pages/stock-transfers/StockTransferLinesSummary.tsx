import { useTranslation } from 'react-i18next'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { StockTransfer } from '@/api/stock-transfers'
import { formatQuantity } from '@/lib/format/display'

type TransferLine = StockTransfer['lines'][number]

/** "OF-1007-MAH × 3": part number (id as fallback) and requested quantity. */
export function transferLineLabel(line: TransferLine): string {
  return `${line.sku ?? line.catalogItemId} × ${formatQuantity(line.requestedQty)}`
}

/** Short form of a transfer's parts: first position inline, the rest behind a "+N weitere" popover with all of them. */
export function StockTransferLinesSummary({ lines }: { lines: TransferLine[] }) {
  const { t } = useTranslation('inventory')
  const [first, ...rest] = lines
  if (!first) return null
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <span className="break-words">{transferLineLabel(first)}</span>
      {rest.length > 0 ? (
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              onClick={(event) => event.stopPropagation()}
              className="inline-flex min-h-11 items-center text-xs text-muted-foreground underline-offset-2 hover:underline md:min-h-0"
            >
              {t('stockTransfers.list.columns.linesMore', { count: rest.length })}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" onClick={(event) => event.stopPropagation()}>
            <p className="mb-2 text-xs font-medium">{t('stockTransfers.list.columns.linesAll')}</p>
            <ul className="space-y-1 text-sm">
              {lines.map((line) => (
                <li key={line.id}>
                  <span className="font-medium">{transferLineLabel(line)}</span>
                  {line.name ? <span className="block text-xs text-muted-foreground">{line.name}</span> : null}
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      ) : null}
    </span>
  )
}
