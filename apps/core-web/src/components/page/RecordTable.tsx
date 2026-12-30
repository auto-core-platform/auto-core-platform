import type { MouseEvent, ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ROW_CLICK_IGNORE } from '@/components/document/line-group-click'
import { cn } from '@/lib/utils'

export interface RecordColumn<Row> {
  id: string
  header: ReactNode
  /** Name on a phone card, for a `header` that is more than text. */
  label?: string
  cell: (row: Row) => ReactNode
  /** `number`: right-aligned, digits of equal width. `action`: a button of the row at its end; the header is only read out. */
  kind?: 'text' | 'number' | 'action'
  /** On a phone card: `title` and `amount` share the first line, `hidden` is left out, `input` opens the second line together with the button of the row, the rest follows with its label. */
  phone?: 'title' | 'amount' | 'input' | 'hidden'
  /** False leaves the value out of the phone card of this row, e.g. the usual VAT rate. */
  onPhone?: (row: Row) => boolean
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

const LABELLED = 'has-[[data-nothing]]:hidden @min-[40rem]/table:has-[[data-nothing]]:table-cell text-muted-foreground before:mr-1 before:content-[attr(data-label)] @min-[40rem]/table:text-foreground @min-[40rem]/table:before:content-none'

const PHONE = {
  title: 'order-1 flex-1 basis-1/2 font-medium',
  amount: 'order-2 shrink-0 text-right font-medium',
  hidden: 'hidden',
  input: cn('order-4', LABELLED),
  rest: cn('order-7', LABELLED),
}

/** What stands before the value on a phone card. */
function phoneLabel<Row>({ kind, label, header }: RecordColumn<Row>): string | undefined {
  if (kind === 'action') return undefined
  const text = label ?? header
  return typeof text === 'string' ? `${text}:` : undefined
}

function Cell<Row>({ column, row, href }: { column: RecordColumn<Row>; row: Row; href: string | null }) {
  const isNumber = column.kind === 'number'
  const isAction = column.kind === 'action'
  const content = column.cell(row)
  const place = column.onPhone?.(row) === false ? 'hidden' : (column.phone ?? 'rest')
  return (
    <td
      data-label={phoneLabel(column)}
      className={cn(CELL, PHONE[place], '@min-[40rem]/table:font-normal', isNumber && 'tabular-nums @min-[40rem]/table:text-right', column.phone === 'amount' && '@min-[40rem]/table:font-medium', isAction && 'order-5 -mr-3 ml-auto self-start @min-[40rem]/table:mr-0 @min-[40rem]/table:w-px @min-[40rem]/table:py-0')}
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
  const hasInputLine = columns.some((column) => column.phone === 'input' || column.kind === 'action')
  return (
    <tr
      onClick={href ? open : undefined}
      // The empty boxes break the line of the card after title and amount, and after an input with its button.
      className={cn('flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 after:order-3 after:basis-full after:content-[""] @min-[40rem]/table:table-row @min-[40rem]/table:after:content-none', hasInputLine && 'before:order-6 before:basis-full before:content-[""] @min-[40rem]/table:before:content-none', href && 'cursor-pointer hover:bg-accent')}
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

/** Read out only on a phone; its cells stand below each other there, so none lies past the edge of the screen. */
function HeadRow<Row>({ columns }: { columns: readonly RecordColumn<Row>[] }) {
  return (
    <thead className="sr-only @min-[40rem]/table:not-sr-only @min-[40rem]/table:table-header-group">
      <tr className="block border-b bg-muted/60 @min-[40rem]/table:table-row">
        {columns.map((column) => (
          <th key={column.id} scope="col" className={cn('block h-9 px-2 text-left text-xs font-medium text-muted-foreground first:pl-4 last:pr-4 @min-[40rem]/table:table-cell', column.kind === 'number' && 'text-right')}>
            {column.kind === 'action' ? <span className="sr-only">{column.header}</span> : column.header}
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
