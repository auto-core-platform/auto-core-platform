import { useState } from 'react'
import { useMutationState } from '@tanstack/react-query'
import { workshopKeys } from '@/api/workshop'
import type { DocumentSaveStatus } from '@/hooks/useDebouncedAutoSave'

/** State of the saves of this page since it was opened. A failed line save stays visible until the next one goes through. */
export function useWorkshopSaveStatus(): DocumentSaveStatus {
  const [openedAt] = useState(() => Date.now())
  const saves = useMutationState({
    filters: { mutationKey: workshopKeys.all, predicate: ({ state }) => state.submittedAt >= openedAt },
    select: ({ state, options }) => ({ status: state.status, line: options.mutationKey?.includes('task-line-items') === true }),
  })
  if (saves.some(({ status }) => status === 'pending')) return 'saving'
  if (saves.filter(({ line }) => line).at(-1)?.status === 'error') return 'error'
  return saves.some(({ status }) => status === 'success') ? 'saved' : 'idle'
}
