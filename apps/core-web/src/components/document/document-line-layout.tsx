import type * as React from 'react'
import { cn } from '@/lib/utils'

/*
 * Look of one line of a document, shared by the sales order and the tasks of a work order. Each document has its own
 * columns. A narrow container shows a card per line. The `line-*` variants are in `index.css`.
 */

/**
 * One grid for the lines of a new, an open and a locked order (AUT-4718): #, description, quantity, unit price,
 * discount, state, VAT (mixed rates only), net total. A narrow container shows a card per line. The `line-*` variants are in `index.css`.
 */
export const LINE_ROW =
  'grid grid-cols-3 items-start gap-x-3 gap-y-3 border-b px-4 py-4 text-sm line-table:gap-x-2 line-table:gap-y-0 line-table:py-1'

/** Classes that numbers share: right-aligned in the table, digits of equal width. */
export const LINE_NUMBER = 'tabular-nums line-table:text-right'

/** Space right of a number inside a field (padding and border); plain numbers and headers keep it to line up. */
export const LINE_NUMBER_INSET = 'line-table:pr-[7px]'

/** Height and look of a field in a line; in the quiet table it has a frame only on hover, on focus and with an error. */
export const LINE_FIELD =
  'min-h-11 px-2 line-table:h-9 line-table:px-1.5 line-table:py-0 line-table:pointer-fine:min-h-9 line-quiet:h-8 line-quiet:pointer-fine:min-h-8 line-quiet:border-transparent line-quiet:bg-transparent line-quiet:shadow-none line-quiet:hover:border-input line-quiet:focus:border-input line-quiet:aria-invalid:border-destructive'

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

/** Height of a field in the line; 44 px on touch. */
export const LINE_MENU_TRIGGER =
  'min-h-11 min-w-11 text-muted-foreground line-table:pointer-fine:size-8 line-table:pointer-fine:min-h-8 line-table:pointer-fine:min-w-8'
