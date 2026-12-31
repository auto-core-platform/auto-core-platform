import { useId, useLayoutEffect, useRef, type HTMLAttributes, type MouseEvent, type ReactNode } from 'react'

import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { isRepeatedClick, ROW_CLICK_IGNORE } from './line-group-click'

/** Where a column goes on the stacked card of a narrow container. */
export type LineGroupMobileArea = 'title' | 'amount' | 'badge' | 'meta'

export interface LineGroupRowState {
  expanded: boolean
  /** Toggles the detail of this row; its button carries `data-row-toggle`. */
  toggle: () => void
  /** Id of the detail region, for `aria-controls`. */
  detailId: string
}

export interface LineGroupColumn<Row> {
  id: string
  /** Translated column label. Also the prefix of the value on the stacked card (meta columns). */
  header: string
  cell: (row: Row, state: LineGroupRowState) => ReactNode
  align?: 'start' | 'end'
  /**
   * Width classes of the table column, e.g. `w-24`. The first column takes the rest.
   * Changing these widths changes the switch point of the table.
   */
  className?: string
  /** Place on the card of a narrow container. Default `meta`. */
  mobileArea?: LineGroupMobileArea
}

export interface LineGroupTableProps<Row> {
  columns: readonly LineGroupColumn<Row>[]
  rows: readonly Row[]
  getRowId: (row: Row) => string
  /** Translated accessible name of the table. */
  label: string
  /** Id of the expanded row, or null. */
  expandedRowId: string | null
  onExpandedRowIdChange: (id: string | null) => void
  /** Content of the expanded row. Rows without it are not expandable. */
  renderDetail?: (row: Row) => ReactNode
  /** Extra attributes of a row group, e.g. `data-` hooks and `tabIndex`. */
  getRowProps?: (row: Row) => HTMLAttributes<HTMLTableSectionElement> & Record<`data-${string}`, string | undefined>
  /** Shown instead of the table while there are no rows. */
  emptyState?: ReactNode
  className?: string
}

function toggleFromRowClick(event: MouseEvent<HTMLTableRowElement>, toggle: () => void) {
  const target = event.target as Element | null
  // Clicks from portals (select lists, menus, dialogs) bubble through React but are not inside the row.
  if (!target || !event.currentTarget.contains(target)) return
  if (target.closest(ROW_CLICK_IGNORE)) return
  // Text of this row is being selected; a selection elsewhere on the page does not matter.
  const selection = window.getSelection()
  if (selection?.toString() && event.currentTarget.contains(selection.anchorNode)) return
  toggle()
}

const AREA_CLASS: Record<LineGroupMobileArea, string> = {
  title: 'flex-1',
  amount: 'shrink-0 text-right',
  badge: 'order-2',
  // A dash (`data-nothing`) keeps its place in the table and disappears on the card.
  meta: 'order-2 has-[[data-nothing]]:hidden @min-[51.75rem]/lines:has-[[data-nothing]]:table-cell text-xs text-muted-foreground @min-[51.75rem]/lines:text-sm @min-[51.75rem]/lines:text-foreground',
}

/**
 * Rows of one document group (e.g. the tasks of a work order) as a table with expandable detail. One DOM for both
 * layouts: from 51.75rem of container width it is a real table with a header row, below it each row group becomes a
 * stacked card (title and amount on top, then one line with the badge and the other values). No horizontal
 * scroll on phones. Generic over the row type; all text comes from the caller.
 *
 * The number belongs to the columns of the task list (TaskList.tsx), the only user: its compact fixed columns
 * (36.75rem) plus 15rem for the name. A second list with other columns has to make it a prop with literal classes.
 */
export function LineGroupTable<Row>({
  columns,
  rows,
  getRowId,
  label,
  expandedRowId,
  onExpandedRowIdChange,
  renderDetail,
  getRowProps,
  emptyState,
  className,
}: LineGroupTableProps<Row>) {
  const baseId = useId()
  const changedAt = useRef(0)
  useLayoutEffect(() => {
    changedAt.current = performance.now()
  }, [expandedRowId])
  /** A click repeated before the row was seen open must not close it; the other controls of the row keep theirs. */
  const dropRepeatedClick = (event: MouseEvent<HTMLTableRowElement>) => {
    const control = (event.target as Element).closest(ROW_CLICK_IGNORE)
    if (control && !control.hasAttribute('data-row-toggle')) return
    if (isRepeatedClick(event, changedAt.current)) event.stopPropagation()
  }
  if (rows.length === 0) return <>{emptyState ?? null}</>
  return (
    <div className={cn('@container/lines min-w-0', className)} data-testid="line-group-table">
      <table
        aria-label={label}
        className="block w-full text-sm @min-[51.75rem]/lines:table @min-[51.75rem]/lines:table-fixed"
      >
        <TableHeader className="sr-only @min-[51.75rem]/lines:not-sr-only @min-[51.75rem]/lines:table-header-group">
          {/* Stacked on cards: side by side the hidden headers would reach past a phone screen. */}
          <TableRow className="block bg-transparent hover:bg-transparent [&>th]:bg-muted/60 @min-[51.75rem]/lines:table-row">
            {columns.map((column, index) => (
              <TableHead
                key={column.id}
                scope="col"
                className={cn(
                  'block h-9 px-2 text-xs font-medium @min-[51.75rem]/lines:table-cell first:rounded-tl-xl first:pl-3 last:rounded-tr-xl last:pr-3',
                  column.align === 'end' && 'text-right',
                  index > 0 && column.className,
                )}
              >
                {column.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        {rows.map((row) => {
          const id = getRowId(row)
          const expandable = Boolean(renderDetail)
          const expanded = expandable && expandedRowId === id
          const detailId = `${baseId}-detail-${id}`
          const state: LineGroupRowState = {
            expanded,
            toggle: () => onExpandedRowIdChange(expanded ? null : id),
            detailId,
          }
          const { className: rowClass, ...rowProps } = getRowProps?.(row) ?? {}
          return (
            <TableBody
              key={id}
              {...rowProps}
              className={cn(
                'block border-t transition-colors first-of-type:border-t-0 focus:outline-none',
                expanded ? 'bg-muted/15' : 'hover:bg-accent',
                '@min-[51.75rem]/lines:table-row-group',
                rowClass,
              )}
            >
              {/* A click anywhere on the summary row toggles it (large pointer target); the keyboard uses the toggle button in the cell. */}
              <TableRow
                onClickCapture={expandable ? dropRepeatedClick : undefined}
                onClick={expandable ? (event) => toggleFromRowClick(event, state.toggle) : undefined}
                className={cn(
                  // The empty box breaks the line of the card after title and amount.
                  'flex flex-wrap items-center gap-x-3 gap-y-1 border-0 px-3 py-2 after:order-1 after:h-0 after:basis-full after:content-[""] hover:bg-transparent @min-[51.75rem]/lines:table-row @min-[51.75rem]/lines:p-0 @min-[51.75rem]/lines:after:content-none',
                  expandable && 'cursor-pointer',
                )}
              >
                {columns.map((column, index) => {
                  const area = column.mobileArea ?? (index === 0 ? 'title' : 'meta')
                  return (
                    <TableCell
                      key={column.id}
                      data-label={column.header}
                      className={cn(
                        'block min-w-0 p-0 @min-[51.75rem]/lines:table-cell @min-[51.75rem]/lines:px-2 @min-[51.75rem]/lines:py-1.5 @min-[51.75rem]/lines:first:pl-3 @min-[51.75rem]/lines:last:pr-3',
                        AREA_CLASS[area],
                        area === 'meta' &&
                          'before:mr-1 before:content-[attr(data-label)_":"] @min-[51.75rem]/lines:before:content-none',
                        column.align === 'end' && '@min-[51.75rem]/lines:text-right',
                      )}
                    >
                      {column.cell(row, state)}
                    </TableCell>
                  )
                })}
              </TableRow>
              {expanded && renderDetail ? (
                <TableRow role="presentation" className="block border-0 hover:bg-transparent @min-[51.75rem]/lines:table-row">
                  <TableCell
                    role="presentation"
                    id={detailId}
                    colSpan={columns.length}
                    className="block p-0 @min-[51.75rem]/lines:table-cell"
                  >
                    {renderDetail(row)}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          )
        })}
      </table>
    </div>
  )
}
