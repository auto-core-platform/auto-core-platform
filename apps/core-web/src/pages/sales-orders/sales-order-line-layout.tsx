import type * as React from 'react'
import { useTranslation } from 'react-i18next'
import { LINE_NUMBER_INSET } from '@/components/document/document-line-layout'
import { cn } from '@/lib/utils'

export {
  CardLabel,
  LineUnit,
  LINE_DESCRIPTION,
  LINE_DISCOUNT_BELOW,
  LINE_DISCOUNT_LABEL,
  LINE_FIELD,
  LINE_MENU_TRIGGER,
  LINE_NUMBER,
  LINE_NUMBER_INSET,
  LINE_ROW,
  LINE_STATE,
  LINE_TEXT,
  LINE_TOTAL_BESIDE_STATE,
} from '@/components/document/document-line-layout'

/**
 * Column tracks, with and without the VAT column (it only shows for mixed rates). With the state column or fields the
 * discount takes a second row until `line-row`. The state column holds "Bestellung vorbereitet" and "Bestellt, Fr., 02.01." beside
 * the pick button in one line; the literals are for Tailwind.
 */
export const LINE_COLUMNS = {
  editable: {
    plain:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_5.5rem_2.75rem] line-row:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_8.5rem_5.5rem_2.75rem] line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_5.5rem_2rem] line-row:line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_5.5rem_2rem]',
    withTax:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_5rem_5.5rem_2.75rem] line-row:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_8.5rem_5rem_5.5rem_2.75rem] line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_3.75rem_5.5rem_2rem] line-row:line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_3.75rem_5.5rem_2rem]',
  },
  editableState: {
    plain:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_9.75rem_5.5rem_2.75rem] line-row:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_8.5rem_9.75rem_5.5rem_2.75rem] line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_9.75rem_5.5rem_2rem] line-row:line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_9.75rem_5.5rem_2rem]',
    withTax:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_9.75rem_5rem_5.5rem_2.75rem] line-row:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_8.5rem_9.75rem_5rem_5.5rem_2.75rem] line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_9.75rem_3.75rem_5.5rem_2rem] line-row:line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_9.75rem_3.75rem_5.5rem_2rem]',
  },
  locked: {
    plain:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_5.5rem]',
    withTax:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_3.75rem_5.5rem]',
  },
  lockedState: {
    plain:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_9.75rem_5.5rem_2rem] line-row:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_9.75rem_5.5rem_2rem]',
    withTax:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_9.75rem_3.75rem_5.5rem_2rem] line-row:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_9.75rem_3.75rem_5.5rem_2rem]',
  },
} as const

/** Column headers; they only show in the table layout. `columns` are the tracks of the rows below. */
export function LineHeaderRow({
  columns,
  state,
  tax,
  editable,
  totalLabel,
}: {
  columns: string
  /** With the column that says where the part stands. */
  state: boolean
  /** With the VAT column. */
  tax: boolean
  editable: boolean
  /** Other name of the last column, e.g. where the amounts are not net. */
  totalLabel?: string
}) {
  const { t } = useTranslation('sales')
  return (
    <div
      role="row"
      className={cn('hidden border-b px-4 py-1.5 text-xs font-medium text-muted-foreground line-table:grid line-table:gap-x-2', columns)}
    >
      <span role="columnheader" className="text-center">{t('orders.create.rowNumber')}</span>
      <span role="columnheader" className={editable ? 'pl-[7px]' : undefined}>{t('orders.create.columns.description')}</span>
      <span role="columnheader" className="text-right">{t('orders.create.columns.qty')}</span>
      <span role="columnheader" className={cn('text-right', LINE_NUMBER_INSET)}>{t('orders.create.columns.price')}</span>
      <span role="columnheader" className={cn('text-right', (editable || state) && 'hidden line-row:block')}>
        {t('orders.create.columns.discount')}
      </span>
      {state && <span role="columnheader">{t('orders.detail.columns.state')}</span>}
      {tax && (
        <span role="columnheader" className={cn('text-right', editable ? 'pr-[27px] line-quiet:pr-[7px]' : LINE_NUMBER_INSET)}>
          {t('orders.create.columns.tax')}
        </span>
      )}
      <span role="columnheader" className="text-right">{totalLabel ?? t('orders.create.columns.total')}</span>
      {(editable || state) && <span role="columnheader" aria-hidden="true" />}
    </div>
  )
}

/** Totals stay in view while the lines scroll; the phone keeps them after the last card. */
export function StickyTotals({ children }: { children: React.ReactNode }) {
  return <div data-sticky-totals className="bg-card md:flex md:flex-wrap md:items-stretch md:sticky md:bottom-0 md:z-10 md:rounded-b-xl">{children}</div>
}
