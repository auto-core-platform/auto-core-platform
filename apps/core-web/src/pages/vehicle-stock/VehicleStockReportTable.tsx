import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronsUpDown, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ariaSortFor, type ReportSort } from './vehicle-stock-report-sort'

export type ReportHeader = { label: string; sortField?: string }

function SortIcon({ state }: { state: 'ascending' | 'descending' | 'none' }) {
  if (state === 'ascending') return <ArrowUp className="size-4" aria-hidden />
  if (state === 'descending') return <ArrowDown className="size-4" aria-hidden />
  return <ChevronsUpDown className="size-4" aria-hidden />
}

function ReportHead({ header, sort, onSort }: { header: ReportHeader; sort?: ReportSort; onSort?: (field: string) => void }) {
  const { t } = useTranslation('vehicleStock')
  const { label, sortField } = header
  if (!sortField || !onSort) return <TableHead>{label}</TableHead>
  const state = ariaSortFor(sort, sortField)
  return (
    <TableHead aria-sort={state}>
      <button
        type="button"
        className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-md px-2 hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        aria-label={t('reports.sortBy', { column: label })}
        onClick={() => onSort(sortField)}
      >
        <span>{label}</span>
        <SortIcon state={state} />
      </button>
    </TableHead>
  )
}

export function ReportTable({
  headers,
  rows,
  loading,
  sort,
  onSort,
  onRowClick,
}: {
  headers: ReportHeader[]
  rows: string[][]
  loading: boolean
  sort?: ReportSort
  onSort?: (field: string) => void
  onRowClick?: (index: number) => void
}) {
  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>{headers.map((header) => <ReportHead key={header.label} header={header} sort={sort} onSort={onSort} />)}</TableRow>
        </TableHeader>
        <TableBody>
          {loading ? <TableSkeleton cols={headers.length} /> : rows.map((row, index) => (
            <TableRow key={`${row[0]}-${index}`} className={onRowClick ? 'cursor-pointer' : undefined} onClick={() => onRowClick?.(index)}>
              {row.map((cell, cellIndex) => <TableCell key={`${headers[cellIndex].label}-${index}`} className="whitespace-nowrap">{cell}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

const SEARCH_DEBOUNCE_MS = 300

/** Plate, VIN and make search; the term goes to the URL after a short pause so the report is not reloaded per keystroke. */
export function ReportSearchField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const { t } = useTranslation('vehicleStock')
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  useEffect(() => {
    if (draft === value) return undefined
    const timer = setTimeout(() => onChange(draft), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [draft, value, onChange])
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

export function ReportEmptyState({ searching }: { searching: boolean }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <Empty className="p-6 md:p-6">
      <EmptyDescription>{searching ? t('reports.searchNoResults') : t('reports.empty')}</EmptyDescription>
    </Empty>
  )
}
