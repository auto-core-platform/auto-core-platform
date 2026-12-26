import { useTranslation } from 'react-i18next'
import type { GrossProfitFigures, GrossProfitFilter, GrossProfitReport, GrossProfitRow, GrossProfitRowKey } from '@/api/gross-profit'
import { formatCurrency, formatNumber, formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'
import { GrossProfitDocuments } from './gross-profit-documents'

const COLUMNS = ['revenue', 'cost', 'gross_profit', 'percent'] as const
// Phone: the label takes its own line, the four figures share a two-column grid below it.
const ROW_LAYOUT = 'grid grid-cols-2 gap-x-3 px-3 py-2 text-left sm:grid-cols-[minmax(0,1fr)_repeat(3,8rem)_5rem]'

const percentText = (value: string | null) => formatPercent(value === null ? null : Number(value))

function cell(figures: GrossProfitFigures, column: (typeof COLUMNS)[number]) {
  return column === 'percent' ? percentText(figures.percent) : formatCurrency(figures[column])
}

function Notes({ current, previous }: { current: GrossProfitFigures; previous: GrossProfitFigures }) {
  const { t } = useTranslation('finance')
  const percent = previous.percent === null ? '' : ` ${t('grossProfit.previousPercent', { percent: percentText(previous.percent) })}`
  return (
    <div className='col-span-full text-xs font-normal text-muted-foreground'>
      {current.sold_hours === null ? null : (
        <p>{t('grossProfit.hours', { hours: formatNumber(Number(current.sold_hours)) })}</p>
      )}
      {Number(current.revenue_without_cost) === 0 ? null : (
        <p className='text-destructive'>
          {t('grossProfit.withoutCost', { amount: formatCurrency(current.revenue_without_cost) })}
        </p>
      )}
      <p>
        {t('grossProfit.previous', {
          revenue: formatCurrency(previous.revenue),
          profit: formatCurrency(previous.gross_profit),
        })}
        {percent}
      </p>
    </div>
  )
}

const LABEL_LAYOUT = 'col-span-2 min-w-0 break-words font-medium sm:col-span-1'

function RowFigures({ current, previous }: { current: GrossProfitFigures; previous: GrossProfitFigures }) {
  const { t } = useTranslation('finance')
  return (
    <>
      {COLUMNS.map((column) => (
        <span key={column} className='tabular-nums sm:text-right'>
          <span className='block text-xs font-normal text-muted-foreground sm:sr-only'>
            {t(`grossProfit.columns.${column}`)}
          </span>
          {cell(current, column)}
        </span>
      ))}
      <Notes current={current} previous={previous} />
    </>
  )
}

function AreaRow({
  data,
  open,
  filter,
  onToggle,
}: {
  data: GrossProfitRow
  open: boolean
  filter: GrossProfitFilter
  onToggle: (row: GrossProfitRowKey | '') => void
}) {
  const { t } = useTranslation('finance')
  return (
    <li>
      <button
        type='button'
        aria-expanded={open}
        data-action-exempt='ui-state'
        className={cn(ROW_LAYOUT, 'min-h-11 w-full hover:bg-muted/50')}
        onClick={() => onToggle(open ? '' : data.row)}
      >
        <span className={LABEL_LAYOUT}>{t(`grossProfit.rows.${data.row}`)}</span>
        <RowFigures current={data.current} previous={data.previous} />
      </button>
      {open ? <GrossProfitDocuments key={data.row} filter={filter} row={data.row} /> : null}
    </li>
  )
}

/** One row per area and the sum; a row opens the documents behind it. */
export function GrossProfitRows({
  report,
  filter,
  openRow,
  onToggle,
}: {
  report: GrossProfitReport
  filter: GrossProfitFilter
  openRow: GrossProfitRowKey | ''
  onToggle: (row: GrossProfitRowKey | '') => void
}) {
  const { t } = useTranslation('finance')
  return (
    <div className='rounded-lg border text-sm'>
      <div aria-hidden='true' className={cn(ROW_LAYOUT, 'border-b font-medium text-muted-foreground max-sm:hidden')}>
        <span>{t('grossProfit.columns.area')}</span>
        {COLUMNS.map((column) => (
          <span key={column} className='text-right'>
            {t(`grossProfit.columns.${column}`)}
          </span>
        ))}
      </div>
      <ul aria-label={t('grossProfit.title')} className='divide-y'>
        {report.rows.map((row) => (
          <AreaRow key={row.row} data={row} open={openRow === row.row} filter={filter} onToggle={onToggle} />
        ))}
        <li className={cn(ROW_LAYOUT, 'bg-muted/50 font-semibold')}>
          <span className={LABEL_LAYOUT}>{t('grossProfit.rows.total')}</span>
          <RowFigures current={report.total.current} previous={report.total.previous} />
        </li>
      </ul>
    </div>
  )
}
