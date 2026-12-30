import type { Access } from '@/access/access'
import { useEffect, useMemo, useSyncExternalStore } from 'react'

import {
  mapRegistryActionsToPalette,
  type PaletteContextAction,
} from '@/components/global-search/global-search-context-actions'
import type { GlobalSearchRecordRef } from '@/components/global-search/global-search-record-route'
import type { EntityActionDefinition } from './entity-action'

/** `record` is null for a page control that is not tied to a record (save view, add widget, ...). */
type RecordActions = {
  record: GlobalSearchRecordRef | null
  items: PaletteContextAction[]
  /** Ids of steps the page has blocked right now; Cmd+K offers them from nowhere else either. */
  blocked?: readonly string[]
}
const NONE_BLOCKED: readonly string[] = []
const mountedActions = new Set<RecordActions>()
const listeners = new Set<() => void>()
let snapshot: RecordActions[] = []

function publish() {
  snapshot = [...mountedActions]
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function getSnapshot() {
  return snapshot
}

/** Exposes actions that depend on the mounted editor's form state or mutation lifecycle. */
export function usePublishCurrentRecordActions<TRecord extends { id: string }, TContext>(
  entity: GlobalSearchRecordRef['entity'],
  record: TRecord,
  definitions: EntityActionDefinition<TRecord, TContext>[],
  context: TContext,
  access: Access,
  description: string,
  /** Keep it in a `useMemo`. */
  blocked: readonly string[] = NONE_BLOCKED,
) {
  const records = useMemo(() => [record], [record])
  usePublishMountedRecordActions(entity, records, definitions, context, access, description, blocked)
}

/** Same store as `usePublishCurrentRecordActions`, for every visible row the palette can focus. */
export function usePublishMountedRecordActions<TRecord extends { id: string }, TContext>(
  entity: GlobalSearchRecordRef['entity'],
  records: readonly TRecord[],
  definitions: EntityActionDefinition<TRecord, TContext>[],
  context: TContext,
  access: Access,
  description: string,
  blocked: readonly string[] = NONE_BLOCKED,
) {
  useEffect(() => {
    const entries = records.map((record) => ({
      record: { entity, id: record.id } as GlobalSearchRecordRef,
      items: mapRegistryActionsToPalette(definitions, access, record, context, () => description),
      blocked,
    }))
    for (const entry of entries) mountedActions.add(entry)
    publish()
    return () => {
      for (const entry of entries) mountedActions.delete(entry)
      publish()
    }
  }, [context, definitions, description, entity, records, access, blocked])
}

export function useCurrentRecordActions(record: GlobalSearchRecordRef | null): PaletteContextAction[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    .filter((entry) => entry.record?.entity === record?.entity && entry.record?.id === record?.id)
    .flatMap((entry) => entry.items)
}

/** Ids of the steps the open page has blocked right now. */
export function useBlockedRecordActions(record: GlobalSearchRecordRef | null): readonly string[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    .filter((entry) => entry.record?.entity === record?.entity && entry.record?.id === record?.id)
    .flatMap((entry) => entry.blocked ?? [])
}

/**
 * Offers the actions of a mounted page control (save view, add widget, "done" of a form) in Cmd+K while it is on screen.
 * The page button and the palette entry run the same definition.
 */
export function usePublishPageActions<TRecord extends object, TContext>(
  definitions: EntityActionDefinition<TRecord, TContext>[],
  record: TRecord,
  context: TContext,
  access: Access,
) {
  useEffect(() => {
    const entry = { record: null, items: mapRegistryActionsToPalette(definitions, access, record, context, () => '') }
    mountedActions.add(entry)
    publish()
    return () => {
      mountedActions.delete(entry)
      publish()
    }
  }, [definitions, record, context, access])
}

/** The palette entries of every page control that is mounted right now; an action offered twice is listed once. */
export function useMountedPageActions(): PaletteContextAction[] {
  const entries = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return useMemo(
    () => [...new Map(entries.filter((entry) => entry.record === null).flatMap((entry) => entry.items).map((item) => [item.id, item])).values()],
    [entries],
  )
}
