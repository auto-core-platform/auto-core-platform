import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Card, CardContent } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useIsMobile } from '@/hooks/use-mobile'

type RecordTableProps = {
  headers: string[]
  emptyText: string
  isEmpty: boolean
  mobileItems?: ReactNode
  /** Above and below the rows, e.g. the history total and "load more". */
  header?: ReactNode
  footer?: ReactNode
  children: ReactNode
}

/** Card with a table whose last column is right-aligned and an empty-state row (card list on phones). */
export function RecordTable({ headers, emptyText, isEmpty, mobileItems, header, footer, children }: RecordTableProps) {
  const isMobile = useIsMobile()

  if (isMobile && mobileItems !== undefined) {
    return (
      <Card>
        <CardContent className='p-0'>
          {header}
          {isEmpty ? (
            <p className='py-4 text-center text-sm text-muted-foreground'>{emptyText}</p>
          ) : (
            <ul className='divide-y divide-border'>{mobileItems}</ul>
          )}
          {footer}
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardContent className='p-0'>
        {header}
        <Table>
          <TableHeader>
            <TableRow>
              {headers.map((header, index) => (
                <TableHead key={header} className={index === headers.length - 1 ? 'text-right' : undefined}>
                  {header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {children}
            {isEmpty && (
              <TableRow>
                <TableCell colSpan={headers.length} className='text-center py-4 text-muted-foreground'>
                  {emptyText}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        {footer}
      </CardContent>
    </Card>
  )
}

type MobileOrderCardProps = {
  to: string
  ariaLabel: string
  title: string
  subtitle: string
  status: string
  total: ReactNode
  /** Line under the subtitle. */
  note?: ReactNode
  /** Full-width lines below title and status. */
  details?: ReactNode
}

// Stretched link: the ::after layer covers the whole (relative) row/card, so the full row stays clickable.
const ROW_LINK_CLASS =
  'inline-flex min-h-11 items-center rounded-sm outline-none after:absolute after:inset-0 after:content-[""] focus-visible:ring-2 focus-visible:ring-ring'

export function MobileOrderCard({ to, ariaLabel, title, subtitle, status, total, note, details }: MobileOrderCardProps) {
  return (
    <li className='relative'>
      <div className='flex min-h-14 items-center justify-between gap-3 px-3 py-2 text-left hover:bg-accent/50'>
        <div className='min-w-0 flex-1'>
          <div className='break-words font-medium'>
            <Link to={to} aria-label={ariaLabel} className={ROW_LINK_CLASS}>
              {title}
            </Link>
          </div>
          <div className='text-sm text-muted-foreground'>{subtitle}</div>
          {note}
        </div>
        <div className='flex shrink-0 flex-col items-end gap-1'>
          <StatusBadge status={status} className='whitespace-nowrap' />
          <div className='text-sm tabular-nums text-muted-foreground'>{total}</div>
        </div>
      </div>
      {details && <div className='space-y-1 px-3 pb-2 text-sm'>{details}</div>}
    </li>
  )
}

type NavigableRowProps = {
  to: string
  ariaLabel: string
  number: string
  /** Second line in the first cell. */
  note?: ReactNode
  children: ReactNode
}

export function NavigableRow({ to, ariaLabel, number, note, children }: NavigableRowProps) {
  return (
    <TableRow className='relative hover:bg-accent/50'>
      <TableCell className='font-medium'>
        <Link to={to} aria-label={ariaLabel} className={ROW_LINK_CLASS}>
          {number}
        </Link>
        {note && <div className='font-normal tabular-nums text-muted-foreground'>{note}</div>}
      </TableCell>
      {children}
    </TableRow>
  )
}
