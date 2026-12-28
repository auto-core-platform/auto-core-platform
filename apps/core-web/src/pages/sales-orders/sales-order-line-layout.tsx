import type * as React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

/**
 * One grid for the lines of a new, an open and a locked order (AUT-4718): #, description, quantity, unit price,
 * discount, state, VAT (mixed rates only), net total. A narrow container shows a card per line. The `line-*` variants are in `index.css`.
 */
export const LINE_ROW =
  'grid grid-cols-3 items-start gap-x-3 gap-y-3 border-b px-4 py-4 text-sm line-table:gap-x-2 line-table:gap-y-0 line-table:py-1'

/**
 * Column tracks, with and without the VAT column (it only shows for mixed rates). With the state column or fields the
 * discount takes a second row until `line-row`; the literals are for Tailwind.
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
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_8.25rem_5.5rem_2.75rem] line-row:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_8.5rem_8.25rem_5.5rem_2.75rem] line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_8.25rem_5.5rem_2rem] line-row:line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_8.25rem_5.5rem_2rem]',
    withTax:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_8.25rem_5rem_5.5rem_2.75rem] line-row:grid-cols-[1.25rem_minmax(0,1fr)_6.25rem_5.5rem_8.5rem_8.25rem_5rem_5.5rem_2.75rem] line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_8.25rem_3.75rem_5.5rem_2rem] line-row:line-quiet:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_8.25rem_3.75rem_5.5rem_2rem]',
  },
  locked: {
    plain:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_5.5rem]',
    withTax:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_3.75rem_5.5rem]',
  },
  lockedState: {
    plain:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_8.25rem_5.5rem_2rem] line-row:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_8.25rem_5.5rem_2rem]',
    withTax:
      'line-table:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_8.25rem_3.75rem_5.5rem_2rem] line-row:grid-cols-[1.25rem_minmax(0,1fr)_6rem_5.25rem_6rem_8.25rem_3.75rem_5.5rem_2rem]',
  },
} as const

/** Classes that numbers share: right-aligned in the table, digits of equal width. */
export const LINE_NUMBER = 'tabular-nums line-table:text-right'

/** Space right of a number inside a field (padding and border); plain numbers and headers keep it to line up. */
export const LINE_NUMBER_INSET = 'line-table:pr-[7px]'

/** Height and look of a field in a line; in the quiet table it has a frame only on hover, on focus and with an error. */
export const LINE_FIELD =
  'min-h-11 line-table:h-9 line-table:px-1.5 line-table:py-0 line-table:pointer-fine:min-h-9 line-quiet:h-8 line-quiet:pointer-fine:min-h-8 line-quiet:border-transparent line-quiet:bg-transparent line-quiet:shadow-none line-quiet:hover:border-input line-quiet:focus:border-input line-quiet:aria-invalid:border-destructive'

/** Plain content on the height of the fields next to it. */
export const LINE_TEXT = 'flex min-h-11 items-center line-table:pointer-fine:min-h-9 line-quiet:pointer-fine:min-h-8'

/** Place of a discount that has its own column only from `line-row` on; before that it follows below the line. */
export const LINE_DISCOUNT_BELOW =
  'order-2 line-table:order-1 line-table:col-span-3 line-table:col-start-2 line-table:flex line-table:flex-wrap line-table:items-center line-table:gap-x-2 line-table:pt-0.5 line-row:order-none line-row:col-span-1 line-row:col-start-auto line-row:block line-row:pt-0'

/** On a card, the state needs two of the three columns for its text and button; the net total stands beside it. */
export const LINE_STATE = 'order-1 col-span-2 line-table:order-none line-table:col-span-1'
export const LINE_TOTAL_BESIDE_STATE = 'order-1 line-table:order-none'

/** The description is a field that grows with its text, so a long one is readable without a click. */
export const LINE_DESCRIPTION =
  'resize-none [overflow-wrap:anywhere] line-table:h-auto line-table:py-[7px] line-table:font-medium line-quiet:h-auto line-quiet:py-[5px]'

/** Its label, in the line of the value as long as there is no column header for it. */
export const LINE_DISCOUNT_LABEL = 'line-table:mb-0 line-row:hidden'

/** Column headers; they only show in the table layout. `columns` are the tracks of the rows below. */
export function LineHeaderRow({
  columns,
  state,
  tax,
  editable,
}: {
  columns: string
  /** With the column that says where the part stands. */
  state: boolean
  /** With the VAT column. */
  tax: boolean
  editable: boolean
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
      <span role="columnheader" className="text-right">{t('orders.create.columns.total')}</span>
      {(editable || state) && <span role="columnheader" aria-hidden="true" />}
    </div>
  )
}

/** Label above a value in the card layout; the column header names it in the table layout. */
export function CardLabel({ htmlFor, children, className }: { htmlFor?: string; children: React.ReactNode; className?: string }) {
  return (
    <label
      htmlFor={htmlFor}
      aria-hidden={htmlFor ? undefined : true}
      className={cn('mb-1 block text-xs font-medium text-muted-foreground', className ?? 'line-table:hidden')}
    >
      {children}
    </label>
  )
}

/** Unit behind a quantity, on a fixed width so the numbers of all lines stay under each other. */
export function LineUnit({ children }: { children: string }) {
  return (
    <span className="w-7 shrink-0 truncate text-left text-muted-foreground" title={children}>
      {children}
    </span>
  )
}

/** Totals stay in view while the lines scroll; the phone keeps them after the last card. */
export function StickyTotals({ children }: { children: React.ReactNode }) {
  return <div data-sticky-totals className="bg-card md:flex md:flex-wrap md:items-stretch md:sticky md:bottom-0 md:z-10 md:rounded-b-xl">{children}</div>
}
