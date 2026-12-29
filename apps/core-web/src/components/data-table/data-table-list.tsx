import { flexRender } from '@tanstack/react-table'
import { Link } from 'react-router-dom'
import { useWindowVirtualizer } from '@tanstack/react-virtual'
import { useLayoutEffect, useRef, useState, type HTMLAttributes, type MouseEvent, type Ref, type ReactNode } from 'react'

import { DataTableRowActions } from './data-table-row-actions'
import { cn } from '@/lib/utils'
import { densityTokens, type DataTableDensity } from '@/lib/density-tokens'
import { getTableRowId, type DataTableBodyRowModel } from './data-table-body-row'
import { isDataTablePendingRow } from './data-table-states'
import { getDataTableColumnMeta, getDataTableMobileSlots, type DataTableMobileSlots } from './data-table-column-meta'
import { getListRowSelectionProps, type DataTableRowBehaviour } from './data-table-row-behaviour'
import type { DataTableInfiniteView } from './use-data-table-infinite'
import { observeScrollOffset, rowSizeEstimate, useDataTableVirtualEffects, useDataTableVirtualOptions } from './use-data-table-virtual'

// Two-line card (min-h-14) until a card has been measured; cards with a details line are taller.
const ESTIMATED_CARD_HEIGHT = 72

type DataTableListProps<TData extends object> = {
  columns: Parameters<typeof getDataTableMobileSlots>[0]
  rows: DataTableBodyRowModel<TData>[]
  density: DataTableDensity
  rowBehaviour?: DataTableRowBehaviour<TData>
  interactionLocked?: boolean
  /** Present in infinite mode: only the cards near the viewport (and the focused one) are rendered, each measured. */
  infiniteView?: DataTableInfiniteView
}

const rowPrimaryClassName = 'flex min-h-14 min-w-40 flex-1 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left'

// Keyboard entry of the card; taps and clicks are handled by the whole card (see `getCardTapProps`).
function TappableRow({ onActivate, children }: { onActivate: () => void; children: ReactNode }) {
  return (
    <div
      role="button"
      tabIndex={0}
      data-row-primary
      className={cn(rowPrimaryClassName, 'cursor-pointer')}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          onActivate()
        }
      }}
    >
      {children}
    </div>
  )
}

const cardControlSelector =
  'a, button, input, select, textarea, label, summary, [role="button"]:not([data-row-primary]), [role="menuitem"], [role="checkbox"], [role="switch"], [role="combobox"]'

/**
 * The whole card opens the row, also the details and additional fields below the title (AUT-2770).
 * Controls keep their own behaviour; a list with only a detail link follows that link.
 */
function getCardTapProps<TData extends object>(record: TData, rowBehaviour: DataTableRowBehaviour<TData> | undefined) {
  const onRowClick = rowBehaviour?.onRowClick
  if (!onRowClick && !rowBehaviour?.getRowHref?.(record)) return {}
  return {
    'data-tappable': true,
    onClick: (event: MouseEvent<HTMLLIElement>) => {
      const card = event.currentTarget
      const target = event.target as Element
      // Portaled menus and dialogs bubble through React but are not part of the card.
      if (!card.contains(target) || target.closest(cardControlSelector)) return
      if (onRowClick) onRowClick(record)
      else card.querySelector<HTMLAnchorElement>('a[data-row-primary]')?.click()
    },
  }
}

function ListRowContent({ title, subtitle, status, trailing }: Record<'title' | 'subtitle' | 'status' | 'trailing', ReactNode>) {
  return (
    <>
      {/* Words wrap only at word boundaries; the text block keeps a minimum width, so the status/trailing block moves below instead of squeezing it. */}
      <div className="min-w-[min(100%,11rem)] flex-1 wrap-normal">
        <div className="break-words font-medium">{title}</div>
        {subtitle ? <div className="break-words text-sm text-muted-foreground sm:truncate">{subtitle}</div> : null}
      </div>
      {status || trailing ? (
        <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
          {status}
          {trailing ? <div className="text-sm tabular-nums text-muted-foreground">{trailing}</div> : null}
        </div>
      ) : null}
    </>
  )
}

type DataTableListRowProps<TData extends object> = {
  row: DataTableBodyRowModel<TData>
  slots: DataTableMobileSlots
  rowBehaviour?: DataTableRowBehaviour<TData>
  interactionLocked?: boolean
  /** Position, measuring and focus tracking of a virtualized card. */
  itemProps?: HTMLAttributes<HTMLLIElement> & { ref?: Ref<HTMLLIElement>; 'data-index'?: number }
}

/** Tap target of a row: the existing `onRowClick`, else the detail link, else plain content. */
function ListRowPrimary<TData extends object>({
  record,
  rowBehaviour,
  children,
}: {
  record: TData
  rowBehaviour?: DataTableRowBehaviour<TData>
  children: ReactNode
}) {
  const rowHref = rowBehaviour?.getRowHref?.(record)
  const onRowClick = rowBehaviour?.onRowClick

  if (onRowClick) {
    return (
      <TappableRow onActivate={() => onRowClick(record)}>
        {children}
      </TappableRow>
    )
  }
  if (rowHref) {
    return (
      <Link to={rowHref} data-row-primary className={rowPrimaryClassName}>
        {children}
      </Link>
    )
  }
  return <div data-row-primary className={rowPrimaryClassName}>{children}</div>
}

function listRowClassName(interactionLocked: boolean, isPending: boolean, extra: string | undefined) {
  return cn(
    'flex flex-wrap items-center',
    interactionLocked && 'opacity-60',
    isPending && 'bg-muted/40 text-muted-foreground',
    'data-[state=selected]:bg-muted',
    'data-[tappable]:cursor-pointer',
    extra,
  )
}

function ListRowAdditionalFields({ row }: { row: DataTableBodyRowModel<object> }) {
  const additionalCells = row.getVisibleCells().filter((cell) =>
    getDataTableColumnMeta(cell.column.columnDef).mobile === 'additional' && cell.getValue() !== '',
  )
  if (additionalCells.length === 0) return null
  return (
    <dl className="grid w-full grid-cols-2 gap-x-2 gap-y-1 px-3 pb-2 text-sm">
      {additionalCells.map((cell) => {
        const { columnDef, id } = cell.column
        const meta = getDataTableColumnMeta(columnDef)
        const label = meta.label ?? (typeof columnDef.header === 'string' ? columnDef.header : undefined)
        return (
          <div key={id} className={cn('min-w-0 wrap-normal break-words', meta.mobileWide && 'col-span-2')}>
            {label ? <dt className={cn('text-muted-foreground', meta.mobileWide && 'sr-only')}>{label}</dt> : null}
            <dd>{flexRender(columnDef.cell as never, cell.getContext() as never)}</dd>
          </div>
        )
      })}
    </dl>
  )
}

function ListRowDetail<TData extends object>({ record, rowBehaviour }: { record: TData; rowBehaviour?: DataTableRowBehaviour<TData> }) {
  const detail = rowBehaviour?.renderRowDetail?.(record)
  return detail ? <div className="w-full">{detail}</div> : null
}

function DataTableListRow<TData extends object>({
  row,
  slots,
  rowBehaviour,
  interactionLocked = false,
  itemProps,
}: DataTableListRowProps<TData>) {
  const record = row.original
  const isPending = isDataTablePendingRow(record)
  const cells = row.getVisibleCells()
  const slot = (id: string | undefined): ReactNode => {
    const cell = cells.find((candidate) => candidate.column.id === id)
    return cell ? flexRender(cell.column.columnDef.cell as never, cell.getContext() as never) : null
  }

  // Display-column buttons (id "actions") have no registry action behind them, so they stay reachable next to the "..." menu.
  // A table with its own actions column and context actions gets the card "..." menu only, never a second one.
  const actionsCell = rowBehaviour?.hasOwnActionsColumn && rowBehaviour.getRowContextActions ? null : slot('actions')
  const selectCell = slot('select')
  const detailsCell = slot(slots.details)
  const activeBehaviour = interactionLocked || isPending ? undefined : rowBehaviour
  const tapProps = getCardTapProps(record, activeBehaviour)

  return (
    <li
      {...itemProps}
      data-table-row="true"
      data-row-id={getTableRowId(record)}
      {...getListRowSelectionProps(rowBehaviour, record)}
      {...tapProps}
      className={listRowClassName(interactionLocked, isPending, itemProps?.className)}
    >
      {/* A visible 44px select control, so selecting never depends on long-press (ADR-0036 R5). */}
      {selectCell ? <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">{selectCell}</label> : null}
      <ListRowPrimary record={record} rowBehaviour={activeBehaviour}>
        <ListRowContent title={slot(slots.title)} subtitle={slot(slots.subtitle)} status={slot(slots.status)} trailing={slot(slots.trailing)} />
      </ListRowPrimary>
      {actionsCell ? (
        <div className="ml-auto max-w-full shrink-0 px-3 [&_button]:min-h-11 [&_button]:min-w-11">{actionsCell}</div>
      ) : null}
      {/* Wide content (controls, notes) needs its own line: inside the slots it would be truncated or squeeze the row. */}
      {detailsCell ? <div className="w-full px-3 pb-2">{detailsCell}</div> : null}
      <ListRowAdditionalFields row={row} />
      <ListRowDetail record={record} rowBehaviour={rowBehaviour} />
      {!interactionLocked && !isPending ? (
        <DataTableRowActions row={record} rowBehaviour={rowBehaviour} />
      ) : null}
    </li>
  )
}

/** Phone list mode of {@link DataTable}: two-line rows (title, subtitle, status, trailing), an optional full-width details line and a "..." row actions menu. */
export function DataTableList<TData extends object>({
  columns,
  rows,
  density,
  rowBehaviour,
  interactionLocked = false,
  infiniteView,
}: DataTableListProps<TData>) {
  const slots = getDataTableMobileSlots(columns)
  const compactClass = density === 'compact' && densityTokens.compactListClass
  const listRef = useRef<HTMLUListElement | null>(null)
  const [scrollMargin, setScrollMargin] = useState(0)
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const rowKeys = rows.map((row) => row.id)

  // The page scrolls, not the list: its distance from the page top moves with banners and filters above it.
  useLayoutEffect(() => {
    const top = listRef.current ? listRef.current.getBoundingClientRect().top + window.scrollY : 0
    setScrollMargin((previous) => (previous === top ? previous : top))
  }, [rows.length, interactionLocked, infiniteView?.needsRefresh, infiniteView?.epoch])

  const virtualizer = useWindowVirtualizer<Element>({
    ...useDataTableVirtualOptions<Window>(infiniteView, rowKeys, focusedKey === null ? -1 : rowKeys.indexOf(focusedKey)),
    observeElementOffset: observeScrollOffset,
    estimateSize: rowSizeEstimate(infiniteView, rowKeys, ESTIMATED_CARD_HEIGHT),
    scrollMargin,
  })
  useDataTableVirtualEffects(virtualizer, infiniteView, rowKeys, scrollMargin)

  if (!infiniteView) {
    return (
      <ul className={cn('divide-y rounded-md border', compactClass)} data-table-list="true" data-density={density} aria-busy={interactionLocked}>
        {rows.map((row) => (
          <DataTableListRow key={row.id} row={row} slots={slots} rowBehaviour={rowBehaviour} interactionLocked={interactionLocked} />
        ))}
      </ul>
    )
  }

  const setSize = infiniteView.ariaRowCount < 0 ? -1 : infiniteView.ariaRowCount - 1
  return (
    <ul
      ref={listRef}
      className={cn('relative overflow-hidden rounded-md border', compactClass)}
      style={{ height: virtualizer.getTotalSize() }}
      data-table-list="true"
      data-density={density}
      aria-busy={interactionLocked}
    >
      {virtualizer.getVirtualItems().map((item) => {
        const row = rows[item.index]
        if (!row) return null
        return (
          <DataTableListRow
            key={row.id}
            row={row}
            slots={slots}
            rowBehaviour={rowBehaviour}
            interactionLocked={interactionLocked}
            itemProps={{
              ref: virtualizer.measureElement,
              'data-index': item.index,
              'aria-posinset': item.index + 1,
              'aria-setsize': setSize,
              className: cn('absolute left-0 top-0 w-full', item.index > 0 && 'border-t'),
              style: { transform: `translateY(${item.start - scrollMargin}px)` },
              onFocus: () => setFocusedKey(row.id),
              onBlur: (event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setFocusedKey(null)
              },
            }}
          />
        )
      })}
    </ul>
  )
}
