import type { MouseEvent, ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ROW_CLICK_IGNORE } from '@/components/document/line-group-click'
import { cn } from '@/lib/utils'

export interface RecordColumn<Row> {
  id: string
  header: ReactNode
  cell: (row: Row) => ReactNode
  /** `number`: right-aligned, digits of equal width. */
  kind?: 'text' | 'number'
  /** On a phone card: `title` and `amount` share the first line, `hidden` is left out, the rest follows with its label. */
  phone?: 'title' | 'amount' | 'hidden'
}

export interface RecordGroup<Row> {
  id: string
  title?: ReactNode
  rows: readonly Row[]
  /** Sum at the end of the group. */
  total?: { label: string; value: string }
}

interface Props<Row> {
  label: string
  columns: readonly RecordColumn<Row>[]
  groups: readonly RecordGroup<Row>[]
  rowId: (row: Row) => string
  /** The record behind a row: the whole row opens it. */
  rowHref?: (row: Row) => string | null
  empty: string
}

const ROW_LINK = 'rounded-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center'

/** The link in the title cell opens the record; a click beside it is only a larger target for the mouse. */
function isPlainRowClick(event: MouseEvent<HTMLTableRowElement>) {
  const target = event.target as Element
  return event.currentTarget.contains(target) && !target.closest(ROW_CLICK_IGNORE) && !window.getSelection()?.toString()
}

const CELL = 'min-w-0 @min-[40rem]/table:px-2 @min-[40rem]/table:py-2 @min-[40rem]/table:first:pl-4 @min-[40rem]/table:last:pr-4 @min-[40rem]/table:table-cell'

const PHONE = {
  title: 'order-1 flex-1 basis-1/2 font-medium',
  amount: 'order-2 shrink-0 text-right font-medium',
  hidden: 'hidden',
  rest: 'order-4 has-[[data-nothing]]:hidden @min-[40rem]/table:has-[[data-nothing]]:table-cell text-muted-foreground before:mr-1 before:content-[attr(data-label)] @min-[40rem]/table:text-foreground @min-[40rem]/table:before:content-none',
}

function Cell<Row>({ column, row, href }: { column: RecordColumn<Row>; row: Row; href: string | null }) {
  const isNumber = column.kind === 'number'
  const content = column.cell(row)
  return (
    <td
      data-label={typeof column.header === 'string' ? `${column.header}:` : undefined}
      className={cn(CELL, PHONE[column.phone ?? 'rest'], '@min-[40rem]/table:font-normal', isNumber && 'tabular-nums @min-[40rem]/table:text-right', column.phone === 'amount' && '@min-[40rem]/table:font-medium')}
    >
      {href ? <Link to={href} className={ROW_LINK}>{content}</Link> : content}
    </td>
  )
}

function BodyRow<Row>({ columns, row, href, linkColumn }: { columns: readonly RecordColumn<Row>[]; row: Row; href: string | null; linkColumn?: string }) {
  const navigate = useNavigate()
  const open = (event: MouseEvent<HTMLTableRowElement>) => {
    if (href && isPlainRowClick(event)) navigate(href)
  }
  return (
    <tr
      onClick={href ? open : undefined}
      // The empty box breaks the line of the card after title and amount.
      className={cn('flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 after:order-3 after:basis-full after:content-[""] @min-[40rem]/table:table-row @min-[40rem]/table:after:content-none', href && 'cursor-pointer hover:bg-accent')}
    >
      {columns.map((column) => <Cell key={column.id} column={column} row={row} href={column.id === linkColumn ? href : null} />)}
    </tr>
  )
}

function GroupRow({ title, total, columns }: { title?: ReactNode; total?: { label: string; value: string }; columns: number }) {
  return (
    <tr className="block bg-muted/40 @min-[40rem]/table:table-row">
      <th scope="rowgroup" colSpan={Math.max(1, columns - (total ? 1 : 0))} className="inline-block px-4 py-2 text-left font-semibold @min-[40rem]/table:table-cell">{title}</th>
      {total ? (
        <td className="float-right px-4 py-2 text-right font-semibold tabular-nums @min-[40rem]/table:float-none @min-[40rem]/table:table-cell" aria-label={`${total.label}: ${total.value}`}>{total.value}</td>
      ) : null}
    </tr>
  )
}

function HeadRow<Row>({ columns }: { columns: readonly RecordColumn<Row>[] }) {
  return (
    <thead className="sr-only @min-[40rem]/table:not-sr-only @min-[40rem]/table:table-header-group">
      <tr className="border-b bg-muted/60">
        {columns.map((column) => (
          <th key={column.id} scope="col" className={cn('h-9 px-2 text-left text-xs font-medium text-muted-foreground first:pl-4 last:pr-4', column.kind === 'number' && 'text-right')}>
            {column.header}
          </th>
        ))}
      </tr>
    </thead>
  )
}

/**
 * Rows of a record (invoice lines, orders of a customer, cars of a customer): one definition for the table and the phone
 * card. No second list for phones, no sideways scrolling.
 */
export function RecordTable<Row>(props: Props<Row>) {
  const { columns, rowId, rowHref } = props
  // Every row that opens something has a link: in the title cell, or in the first one.
  const linkColumn = (columns.find((column) => column.phone === 'title') ?? columns[0])?.id
  const filled = props.groups.filter((group) => group.rows.length > 0)
  if (filled.length === 0) {
    return <p className="rounded-xl border bg-card px-4 py-6 text-center text-sm text-muted-foreground">{props.empty}</p>
  }
  return (
    <div className="@container/table min-w-0 overflow-hidden rounded-xl border bg-card shadow-xs">
      <table aria-label={props.label} className="block w-full text-sm @min-[40rem]/table:table">
        <HeadRow columns={columns} />
        {filled.map((group) => (
          <tbody key={group.id} className="block divide-y border-t first-of-type:border-t-0 @min-[40rem]/table:table-row-group">
            {group.title || group.total ? <GroupRow title={group.title} total={group.total} columns={columns.length} /> : null}
            {group.rows.map((row) => <BodyRow key={rowId(row)} columns={columns} row={row} href={rowHref?.(row) ?? null} linkColumn={linkColumn} />)}
          </tbody>
        ))}
      </table>
    </div>
  )
}
