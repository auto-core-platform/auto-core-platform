import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatCurrency } from '@/lib/format'
import { cn } from '@/lib/utils'

const COLUMNS = ['net', 'vat', 'gross'] as const
// Phone: the label takes its own line, the three amounts share the next one.
const ROW_LAYOUT = 'grid grid-cols-3 gap-x-3 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_repeat(3,8rem)]'

export type AmountRow = {
  key: string
  label: ReactNode
  net: string
  vat: string
  gross: string
  strong?: boolean
}

/** Net, VAT and gross per row; the column names are a header from 640px and a caption per amount below. */
export function RevenueAmountList({ label, rows }: { label: string; rows: AmountRow[] }) {
  const { t } = useTranslation('finance')
  return (
    <div className='rounded-lg border text-sm'>
      <div aria-hidden='true' className={cn(ROW_LAYOUT, 'border-b font-medium text-muted-foreground max-sm:hidden')}>
        <span />
        {COLUMNS.map((column) => (
          <span key={column} className='text-right'>
            {t(`revenue.columns.${column}`)}
          </span>
        ))}
      </div>
      <ul aria-label={label} className='divide-y'>
        {rows.map((row) => (
          <li key={row.key} className={cn(ROW_LAYOUT, row.strong && 'bg-muted/50 font-semibold')}>
            <div className='col-span-3 min-w-0 break-words sm:col-span-1'>{row.label}</div>
            {COLUMNS.map((column) => (
              <div key={column} className='tabular-nums sm:text-right'>
                <span className='block text-xs font-normal text-muted-foreground sm:sr-only'>
                  {t(`revenue.columns.${column}`)}
                </span>
                {formatCurrency(row[column])}
              </div>
            ))}
          </li>
        ))}
      </ul>
    </div>
  )
}
