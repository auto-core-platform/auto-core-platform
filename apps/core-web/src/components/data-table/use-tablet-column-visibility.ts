import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { functionalUpdate } from '@tanstack/react-table'
import type { ColumnVisibilityState, OnChangeFn } from '@tanstack/react-table'
import type { LegacyColumnDef } from '@tanstack/react-table/legacy'
import { getDataTableColumnMeta } from './data-table-column-meta'

// A landscape touch tablet (exactly 1024 px) counts as a tablet too, like the sidebar rule in sidebar-state.
const TABLET_QUERY = '(min-width: 768px) and (max-width: 1023px), (width: 1024px) and (pointer: coarse)'

function subscribeTablet(onChange: () => void) {
  const mql = window.matchMedia(TABLET_QUERY)
  mql.addEventListener('change', onChange)
  return () => mql.removeEventListener('change', onChange)
}

export function useIsTablet() {
  return useSyncExternalStore(subscribeTablet, () => window.matchMedia(TABLET_QUERY).matches, () => false)
}

function tabletColumnIds<TData extends object>(columns: readonly LegacyColumnDef<TData>[]): string[] {
  return columns.flatMap((column) => {
    if ('columns' in column) return tabletColumnIds(column.columns ?? [])
    if (!getDataTableColumnMeta(column).hideOnTablet) return []
    if ('accessorKey' in column) return [column.id ?? String(column.accessorKey).replaceAll('.', '_')]
    return 'accessorFn' in column && column.id ? [column.id] : []
  })
}

/** What the table shows on a tablet: `hideOnTablet` columns are off unless the user turned them on in this table. */
export function resolveTabletVisibility(base: ColumnVisibilityState, tabletIds: readonly string[], shown: ReadonlySet<string>): ColumnVisibilityState {
  return { ...base, ...Object.fromEntries(tabletIds.map((id) => [id, base[id] !== false && shown.has(id)])) }
}

/**
 * Tablets (768 to 1023 px, and 1024 px with touch) start without the `hideOnTablet` columns so the main columns fit. The choice lives in local
 * state and never reaches `?cols=`, so links and saved views keep their meaning on every width.
 */
export function useTabletColumnVisibility<TData extends object>(
  columns: readonly LegacyColumnDef<TData>[],
  base: ColumnVisibilityState,
  setBase: OnChangeFn<ColumnVisibilityState>,
) {
  const tablet = useIsTablet()
  const tabletIds = useMemo(() => tabletColumnIds(columns), [columns])
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set())
  const active = tablet && tabletIds.length > 0
  const effective = useMemo(() => (active ? resolveTabletVisibility(base, tabletIds, shown) : base), [active, base, tabletIds, shown])

  const setVisibility: OnChangeFn<ColumnVisibilityState> = useCallback(
    (update) => {
      if (!active) return setBase(update)
      const next = functionalUpdate(update, effective)
      // "Reset" sends a state without the column: back to the tablet default, and out of the stored layout.
      const reset = tabletIds.filter((id) => !(id in next))
      const turnedOn = tabletIds.filter((id) => next[id] === true && effective[id] !== true)
      const turnedOff = tabletIds.filter((id) => next[id] === false && effective[id] !== false)
      setShown((previous) => new Set([...previous, ...turnedOn].filter((id) => !turnedOff.includes(id) && !reset.includes(id))))
      // Only what the stored layout has to know changes: a column turned on that `?cols=` hides, and every other column.
      setBase((previous) => ({
        ...next,
        ...Object.fromEntries(
          tabletIds.filter((id) => !reset.includes(id)).map((id) => [id, turnedOn.includes(id) ? true : previous[id]]),
        ),
      }))
    },
    [active, effective, setBase, tabletIds],
  )

  return { columnVisibility: effective, setColumnVisibility: setVisibility }
}
