import type { Access } from '@/access/access'
import { useEffect, useMemo, useSyncExternalStore } from 'react'

import {
  mapRegistryActionsToPalette,
  type PaletteContextAction,
} from '@/components/global-search/global-search-context-actions'
import type { GlobalSearchRecordRef } from '@/components/global-search/global-search-record-route'
import type { EntityActionDefinition } from './entity-action'

type RecordActions = { record: GlobalSearchRecordRef; items: PaletteContextAction[] }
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
) {
  const records = useMemo(() => [record], [record])
  usePublishMountedRecordActions(entity, records, definitions, context, access, description)
}

/** Same store as `usePublishCurrentRecordActions`, for every visible row the palette can focus. */
export function usePublishMountedRecordActions<TRecord extends { id: string }, TContext>(
  entity: GlobalSearchRecordRef['entity'],
  records: readonly TRecord[],
  definitions: EntityActionDefinition<TRecord, TContext>[],
  context: TContext,
  access: Access,
  description: string,
) {
  useEffect(() => {
    const entries = records.map((record) => ({
      record: { entity, id: record.id } as GlobalSearchRecordRef,
      items: mapRegistryActionsToPalette(definitions, access, record, context, () => description),
    }))
    for (const entry of entries) mountedActions.add(entry)
    publish()
    return () => {
      for (const entry of entries) mountedActions.delete(entry)
      publish()
    }
  }, [context, definitions, description, entity, records, access])
}

export function useCurrentRecordActions(record: GlobalSearchRecordRef | null): PaletteContextAction[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    .filter((entry) => entry.record.entity === record?.entity && entry.record.id === record.id)
    .flatMap((entry) => entry.items)
}
