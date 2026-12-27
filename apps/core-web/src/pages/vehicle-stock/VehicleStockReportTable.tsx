import { type ReactElement, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronsUpDown, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useIsMobile } from '@/hooks/use-mobile'
import { useDebouncedSearchDraft } from '@/hooks/useDebouncedSearchDraft'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ariaSortFor, type ReportSort, type ReportSortDirection } from './vehicle-stock-report-sort'

export type ReportHeader = { label: string; sortField?: string; align?: 'right' }

function SortIcon({ state }: { state: 'ascending' | 'descending' | 'none' }) {
  if (state === 'ascending') return <ArrowUp className="size-4" aria-hidden />
  if (state === 'descending') return <ArrowDown className="size-4" aria-hidden />
  return <ChevronsUpDown className="size-4" aria-hidden />
}

function ReportHead({ header, sort, onSort }: { header: ReportHeader; sort?: ReportSort; onSort?: (field: string) => void }) {
  const { t } = useTranslation('vehicleStock')
  const { label, sortField } = header
  const right = header.align === 'right'
  if (!sortField || !onSort) return <TableHead className={right ? 'text-right' : undefined}>{label}</TableHead>
  const state = ariaSortFor(sort, sortField)
  return (
    <TableHead aria-sort={state} className={right ? 'text-right' : undefined}>
      <button
        type="button"
        className={`${right ? '-mr-2' : '-ml-2'} inline-flex min-h-11 items-center gap-1 rounded-md px-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring`}
        aria-label={t('reports.sortBy', { column: label })}
        onClick={() => onSort(sortField)}
      >
        <span>{label}</span>
        <SortIcon state={state} />
      </button>
    </TableHead>
  )
}

export type ReportCell = string | ReactElement | { text: string; title: string }

function ReportTableCell({ cell, align }: { cell: ReportCell; align?: 'right' }) {
  const isText = typeof cell === 'object' && 'text' in cell
  return (
    <TableCell className={align === 'right' ? 'whitespace-nowrap text-right tabular-nums' : 'whitespace-nowrap'} title={isText ? cell.title : undefined}>
      {isText ? cell.text : cell}
    </TableCell>
  )
}

export type ReportCard = { title: string; subtitle: string; trailing: string; trailingSub: string; detail?: string; detailTitle?: string }

/** A card without a target (no right to open it) is plain content, not a dead button. */
function CardBody({ onClick, children }: { onClick: (() => void) | undefined; children: ReactNode }) {
  const className = 'flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left'
  if (!onClick) return <div className={className}>{children}</div>
  return <button type="button" className={className} onClick={onClick}>{children}</button>
}

/** Phone (below md, like DataTable list mode): one tappable card per row, so vehicle and key figures are visible without sideways scrolling. */
function ReportCards({ cards, loading, onRowClick }: { cards: ReportCard[]; loading: boolean; onRowClick?: (index: number) => void }) {
  if (loading) return <div className="space-y-2" aria-hidden="true">{[0, 1, 2].map((key) => <div key={key} className="h-14 animate-pulse rounded-md border bg-muted/40" />)}</div>
  return (
    <ul className="divide-y rounded-md border" data-report-cards="true">
      {cards.map((card, index) => (
        <li key={`${card.title}-${card.subtitle}-${index}`}>
          <CardBody onClick={onRowClick ? () => onRowClick(index) : undefined}>
            <span className="min-w-0 flex-1">
              <span className="block break-words font-medium">{card.title}</span>
              <span className="block break-words text-sm text-muted-foreground">{card.subtitle}</span>
              {card.detail ? <span className="block break-words text-sm text-muted-foreground" title={card.detailTitle}>{card.detail}</span> : null}
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span className="block font-medium">{card.trailing}</span>
              <span className="block text-sm text-muted-foreground">{card.trailingSub}</span>
            </span>
          </CardBody>
        </li>
      ))}
    </ul>
  )
}

const DEFAULT_SORT = 'default'

/** Phone has no column headers, so the sort is a select: the same fields, highest or lowest first. */
function PhoneSortSelect({ headers, sort, onSort }: { headers: ReportHeader[]; sort?: ReportSort; onSort: (field: string, direction?: ReportSortDirection) => void }) {
  const { t } = useTranslation('vehicleStock')
  const value = sort ? `${sort.field}:${sort.direction}` : DEFAULT_SORT
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const [field, direction] = next.split(':')
        onSort(field, next === DEFAULT_SORT ? undefined : (direction as ReportSortDirection))
      }}
    >
      <SelectTrigger className="w-full" aria-label={t('reports.sortLabel')}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={DEFAULT_SORT}>{t('reports.sortDefault')}</SelectItem>
        {headers.flatMap((header) => (header.sortField ? [
          <SelectItem key={`${header.sortField}:desc`} value={`${header.sortField}:desc`}>{t('reports.sortHighest', { column: header.label })}</SelectItem>,
          <SelectItem key={`${header.sortField}:asc`} value={`${header.sortField}:asc`}>{t('reports.sortLowest', { column: header.label })}</SelectItem>,
        ] : []))}
      </SelectContent>
    </Select>
  )
}

export function ReportTable({
  headers,
  rows,
  cards,
  loading,
  sort,
  onSort,
  onSetSort,
  onRowClick,
}: {
  headers: ReportHeader[]
  rows: ReportCell[][]
  cards: ReportCard[]
  loading: boolean
  sort?: ReportSort
  onSort: (field: string) => void
  onSetSort: (field: string, direction?: ReportSortDirection) => void
  onRowClick?: (index: number) => void
}) {
  const isPhone = useIsMobile()
  if (isPhone) {
    return (
      <div className="space-y-3">
        <PhoneSortSelect headers={headers} sort={sort} onSort={onSetSort} />
        <ReportCards cards={cards} loading={loading} onRowClick={onRowClick} />
      </div>
    )
  }
  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>{headers.map((header) => <ReportHead key={header.label} header={header} sort={sort} onSort={onSort} />)}</TableRow>
        </TableHeader>
        <TableBody>
          {loading ? <TableSkeleton cols={headers.length} /> : rows.map((row, index) => (
            <TableRow key={index} className={onRowClick ? 'cursor-pointer' : undefined} onClick={() => onRowClick?.(index)}>
              {row.map((cell, cellIndex) => <ReportTableCell key={`${headers[cellIndex].label}-${index}`} cell={cell} align={headers[cellIndex].align} />)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

/** Plate, VIN and make search; the term goes to the URL after a short pause so the report is not reloaded per keystroke. */
export function ReportSearchField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const { t } = useTranslation('vehicleStock')
  const [draft, setDraft] = useDebouncedSearchDraft(value, onChange)
  return (
    <div className="relative w-64 max-sm:w-full">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        className="pl-9"
        value={draft}
        maxLength={100}
        aria-label={t('reports.searchLabel')}
        placeholder={t('reports.searchPlaceholder')}
        onChange={(event) => setDraft(event.target.value)}
      />
    </div>
  )
}

/** Replaces the table when a report has no rows: text per tab and a way out (reset the filters / widen the period). */
export function ReportEmptyState({ tab, searching, action }: { tab: 'age' | 'margin'; searching: boolean; action: ReactNode }) {
  const { t } = useTranslation('vehicleStock')
  const text = tab === 'margin' ? t('reports.emptyMargin') : searching ? t('reports.searchNoResults') : t('reports.empty')
  return (
    <Empty className="p-6 md:p-6">
      <EmptyDescription>{text}</EmptyDescription>
      <div className="max-sm:[&_button]:min-h-11">{action}</div>
    </Empty>
  )
}
