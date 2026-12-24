import type { LegacyReactTable as Table } from '@tanstack/react-table/legacy'

import { serializeCsv } from '@/lib/csv'
import { getRouteSectionTitle } from '@/lib/document-title'
import { INFINITE_LIST_ROW_CAP } from '@/lib/infinite-list-query'
import { getDataTableColumnLabel } from './data-table-column-label'
import { getDataTableColumnMeta, type DataTableCsvPart } from './data-table-column-meta'
import type { DataTableInfiniteView } from './use-data-table-infinite'

// Text-like form fields show their value as a property rather than as text, and that value is what a reader sees.
const TEXT_INPUT_TYPES = new Set(['date', 'datetime-local', 'email', 'month', 'number', 'search', 'tel', 'text', 'time', 'url', 'week'])

// Companion text shown only on some screen sizes or only to screen readers is not cell data.
const NON_DATA_CLASSES = new Set(['sr-only', 'sm:hidden', 'md:hidden', 'lg:hidden', 'xl:hidden'])

function isNonDataElement(element: Element): boolean {
  // Icons carry no text either.
  if (element.matches('svg')) return true
  // Row actions inside a cell opt out of the export.
  if (element.hasAttribute('data-csv-skip')) return true
  return Array.from(element.classList).some((name) => NON_DATA_CLASSES.has(name))
}

/** Text of a node as a reader sees it: adjacent elements are separated by a space, so badges stay apart. */
function readDisplayedText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (node instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(node.type) ? node.value : ''
  if (node instanceof HTMLTextAreaElement) return node.value
  if (node instanceof HTMLSelectElement) return Array.from(node.selectedOptions, (option) => option.textContent ?? '').join(' ')
  if (!(node instanceof Element) || isNonDataElement(node)) return ''
  if (node.tagName === 'BR') return ' '

  let text = ''
  for (const child of Array.from(node.childNodes)) text = joinDisplayedText(text, child)
  return text
}

/** Appends a child's text: list items are separate entries (several reasons) and get a comma, other elements a space. */
function joinDisplayedText(text: string, child: ChildNode): string {
  if (child instanceof HTMLLIElement && text.trim()) return `${text.trimEnd()}, ${readDisplayedText(child)}`
  const separator = child.nodeType === Node.ELEMENT_NODE && text && !text.endsWith(' ') ? ' ' : ''
  return text + separator + readDisplayedText(child)
}

const ISO_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/

/** `DD.MM.YYYY` of the cell's `<time dateTime>`, or undefined when the cell carries no ISO date. */
function readCsvDate(cell: Element): string | undefined {
  const match = ISO_DATE_PREFIX.exec(cell.querySelector('time[datetime]')?.getAttribute('datetime') ?? '')
  return match ? `${match[3]}.${match[2]}.${match[1]}` : undefined
}

type ExportColumn = { id: string; accessorFn?: unknown; columnDef: { meta?: unknown } }

function readCsvCell(cell: Element, column: ExportColumn): string {
  const date = getDataTableColumnMeta(column.columnDef).csv === 'date' ? readCsvDate(cell) : undefined
  return date ?? readDisplayedText(cell).replace(/\s+/g, ' ').trim()
}

/** The `parts` a column declares, or none: such a column is exported as one cell. */
function getCsvParts(column: ExportColumn): readonly DataTableCsvPart[] {
  const csv = getDataTableColumnMeta(column.columnDef).csv
  return typeof csv === 'object' ? csv.parts : []
}

/** Text of the element marked `data-csv-part="<id>"` inside the cell, or its `data-csv-value` if the CSV differs from the screen. */
function readCsvPart(cell: Element, id: string): string {
  const part = Array.from(cell.querySelectorAll('[data-csv-part]')).find((candidate) => candidate.getAttribute('data-csv-part') === id)
  if (!part) return ''
  return part.getAttribute('data-csv-value') ?? readDisplayedText(part).replace(/\s+/g, ' ').trim()
}

/**
 * Serialises rendered table rows as the user reads them: formatted amounts, names and labels,
 * not the raw record values. A column with `meta.csv.parts` becomes one CSV column per part.
 */
export function buildDataTableCsvFromDom<TData extends object>(
  columns: ReturnType<typeof getDataTableExportColumns<TData>>,
  renderedRows: Element[],
  footerNotice?: string,
): string {
  const rows = renderedRows.map((row) => Array.from(row.children))
  const exportColumns = columns.flatMap((column) => {
    const cellFor = (cells: Element[]) => cells.find((candidate) => candidate.getAttribute('data-column-id') === column.id)
    const parts = getCsvParts(column)
    if (parts.length > 0) {
      return parts.map((part) => ({
        header: part.header,
        keep: true,
        texts: rows.map((cells) => {
          const cell = cellFor(cells)
          return cell ? readCsvPart(cell, part.id) : ''
        }),
      }))
    }
    const texts = rows.map((cells) => {
      const cell = cellFor(cells)
      return cell ? readCsvCell(cell, column) : ''
    })
    // A column without an accessor is data only if it shows text, which leaves out icon and checkbox columns.
    const keep = typeof column.accessorFn !== 'undefined' || texts.some((text) => text !== '')
    return [{ header: getDataTableColumnLabel(column), keep, texts }]
  })
  const kept = exportColumns.filter((column) => column.keep)
  if (kept.length === 0) return ''
  const body = rows.map((_, rowIndex) => kept.map((column) => column.texts[rowIndex]))
  if (footerNotice) body.push([footerNotice])

  return serializeCsv([kept.map((column) => column.header), ...body])
}

/**
 * Serialises the cells currently rendered in `root` (used for synchronous offset-page exports when all rows are in DOM).
 */
export function buildDataTableCsv<TData extends object>(table: Table<TData>, root: Element | null): string {
  const columns = getDataTableExportColumns(table)
  const renderedRows = root ? Array.from(root.querySelectorAll('tbody tr[data-table-row]')) : []
  return buildDataTableCsvFromDom(columns, renderedRows)
}

type InfinitePageFetchResult = {
  data?: { pages?: Array<{ data?: unknown[] }> }
  hasNextPage?: boolean
  isError?: boolean
  isFetchNextPageError?: boolean
}

export function isInfiniteCsvCapped(infiniteView: DataTableInfiniteView, rowCount: number, hasMoreOverride?: boolean): boolean {
  if (rowCount < INFINITE_LIST_ROW_CAP) return false
  return Boolean(hasMoreOverride ?? infiniteView.hasNextPage)
}

export async function fetchRemainingInfinitePages(
  infiniteView: DataTableInfiniteView,
  initialCount: number,
  isCancelled: () => boolean,
): Promise<{ status: 'done'; capped: boolean; minRows: number } | { status: 'error' | 'cancelled' }> {
  let hasMore = infiniteView.hasNextPage
  let loadedCount = initialCount

  while (hasMore && loadedCount < INFINITE_LIST_ROW_CAP) {
    let result: InfinitePageFetchResult | undefined
    try {
      result = (await infiniteView.fetchNextPage()) as InfinitePageFetchResult | undefined
    } catch {
      return isCancelled() ? { status: 'cancelled' } : { status: 'error' }
    }
    if (isCancelled()) return { status: 'cancelled' }
    if (!result || result.isError || result.isFetchNextPageError) return { status: 'error' }
    loadedCount = result.data?.pages?.reduce((sum, page) => sum + (page.data?.length ?? 0), 0) ?? loadedCount
    hasMore = Boolean(result.hasNextPage)
  }

  return {
    status: 'done',
    capped: isInfiniteCsvCapped(infiniteView, loadedCount, hasMore),
    minRows: Math.min(loadedCount, INFINITE_LIST_ROW_CAP),
  }
}

/**
 * Visible columns that can hold data. The actions column is left out, and so are structural columns
 * without an accessor that the user cannot hide, such as icon columns.
 */
export function getDataTableExportColumns<TData extends object>(table: Table<TData>) {
  return table
    .getAllLeafColumns()
    .filter((column) => column.getIsVisible() || getDataTableColumnMeta(column.columnDef).alwaysExport === true)
    .filter((column) => typeof column.accessorFn !== 'undefined' || (column.id !== 'actions' && column.getCanHide()))
}

/** True when an export column is not on screen, so the rendered table rows lack its cells. */
export function hasHiddenExportColumns<TData extends object>(table: Table<TData>): boolean {
  return getDataTableExportColumns(table).some((column) => !column.getIsVisible())
}

/** Lower-case ASCII slug for file names, e.g. "Werkstatt GmbH" becomes werkstatt-gmbh. */
export function slugifyFileNamePart(value: string | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function toLocalIsoDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * An explicit file name wins; then the saved-view title ("Invoices" becomes invoices.csv);
 * otherwise the page title plus today's date, e.g. kunden_2026-12-05.csv, never a bare export.csv.
 */
export function getDataTableCsvFileName(
  csvFileName: string | undefined,
  title: string | undefined,
  options: { pathname?: string; now?: Date } = {},
): string {
  if (csvFileName) return csvFileName

  const base = slugifyFileNamePart(title)
  if (base) return `${base}.csv`

  const pathname = options.pathname ?? (typeof window === 'undefined' ? '/' : window.location.pathname)
  const pageBase = slugifyFileNamePart(getRouteSectionTitle(pathname)) || 'liste'
  return `${pageBase}_${toLocalIsoDate(options.now ?? new Date())}.csv`
}
