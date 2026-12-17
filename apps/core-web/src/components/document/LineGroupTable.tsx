import { useId, type HTMLAttributes, type MouseEvent, type ReactNode } from 'react'

import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

/** Where a column goes on the stacked card of a narrow container. */
export type LineGroupMobileArea = 'title' | 'amount' | 'badge' | 'meta'

export interface LineGroupRowState {
  expanded: boolean
  /** Toggles the detail of this row. */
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
  /** Width classes of the table column, e.g. `w-24`. The first column takes the rest. */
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

/** Controls inside a row keep their own click; only a click on plain row content toggles the row. */
const ROW_CLICK_IGNORE = 'a, button, input, select, textarea, label, [role="button"], [role="checkbox"], [role="combobox"], [contenteditable="true"]'

function toggleFromRowClick(event: MouseEvent<HTMLTableRowElement>, toggle: () => void) {
  const target = event.target as Element | null
  // Clicks from portals (select lists, menus, dialogs) bubble through React but are not inside the row.
  if (!target || !event.currentTarget.contains(target)) return
  if (target.closest(ROW_CLICK_IGNORE)) return
  if (window.getSelection()?.toString()) return
  toggle()
}

const AREA_CLASS: Record<LineGroupMobileArea, string> = {
  title: 'col-start-1 row-start-1',
  amount: 'col-start-2 row-start-1 text-right',
  badge: 'col-span-2',
  meta: 'col-span-2 text-xs text-muted-foreground',
}

/**
 * Rows of one document group (e.g. the tasks of a work order) as a table with expandable detail. One DOM for both
 * layouts: from 32rem of container width it is a real table with a header row, below it each row group becomes a
 * stacked card (title and amount on top, then the badge and the meta lines with their column label). No horizontal
 * scroll on phones. Generic over the row type; all text comes from the caller.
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
  if (rows.length === 0) return <>{emptyState ?? null}</>
  return (
    <div className={cn('@container/lines min-w-0', className)} data-testid="line-group-table">
      <table
        aria-label={label}
        className="block w-full text-sm @min-[32rem]/lines:table @min-[32rem]/lines:table-fixed"
      >
        <TableHeader className="sr-only @min-[32rem]/lines:not-sr-only @min-[32rem]/lines:table-header-group">
          <TableRow className="hover:bg-transparent">
            {columns.map((column, index) => (
              <TableHead
                key={column.id}
                scope="col"
                className={cn(
                  'h-9 px-3 text-xs font-medium',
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
                'mb-2 block rounded-lg border transition-colors hover:bg-accent focus:outline-none',
                '@min-[32rem]/lines:mb-0 @min-[32rem]/lines:table-row-group @min-[32rem]/lines:rounded-none @min-[32rem]/lines:border-0 @min-[32rem]/lines:border-t',
                rowClass,
              )}
            >
              {/* A click anywhere on the summary row toggles it (large pointer target); the keyboard uses the toggle button in the cell. */}
              <TableRow
                onClick={expandable ? (event) => toggleFromRowClick(event, state.toggle) : undefined}
                className={cn(
                  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-0 px-3 py-2.5 hover:bg-transparent @min-[32rem]/lines:table-row @min-[32rem]/lines:p-0',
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
                        'block min-w-0 p-0 @min-[32rem]/lines:table-cell @min-[32rem]/lines:px-3 @min-[32rem]/lines:py-2.5',
                        AREA_CLASS[area],
                        area === 'meta' &&
                          'before:mr-1 before:content-[attr(data-label)_":"] @min-[32rem]/lines:before:content-none',
                        column.align === 'end' && '@min-[32rem]/lines:text-right',
                      )}
                    >
                      {column.cell(row, state)}
                    </TableCell>
                  )
                })}
              </TableRow>
              {expanded && renderDetail ? (
                <TableRow role="presentation" className="block border-0 hover:bg-transparent @min-[32rem]/lines:table-row">
                  <TableCell
                    role="presentation"
                    id={detailId}
                    colSpan={columns.length}
                    className="block p-0 @min-[32rem]/lines:table-cell"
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
