import { useEffect, useSyncExternalStore } from 'react'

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
  role: string | undefined,
  description: string,
) {
  useEffect(() => {
    const entry = {
      record: { entity, id: record.id },
      items: mapRegistryActionsToPalette(definitions, role, record, context, () => description),
    }
    mountedActions.add(entry)
    publish()
    return () => {
      mountedActions.delete(entry)
      publish()
    }
  })
}

export function useCurrentRecordActions(record: GlobalSearchRecordRef | null): PaletteContextAction[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
    .filter((entry) => entry.record.entity === record?.entity && entry.record.id === record.id)
    .flatMap((entry) => entry.items)
}
