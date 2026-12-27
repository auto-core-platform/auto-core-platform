import { useState } from 'react'
import { UnsavedChangesDialog } from '@/components/hr/UnsavedChangesDialog'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'
import type { SaveState } from '../types'

type UnsentInputGuardProps = {
  fileCount: number
  checklistWaiting: boolean
  noteState: SaveState
}

/**
 * AUT-3198: what only this open page sends once the connection is back (files, checklist input, the finding note)
 * would be lost or stay behind on leaving or reloading, so it asks first.
 */
export function UnsentInputGuard({ fileCount, checklistWaiting, noteState }: UnsentInputGuardProps) {
  const online = useOnlineStatus()
  const [leave, setLeave] = useState<(() => void) | null>(null)
  const noteWaiting = !online && (noteState === 'saving' || noteState === 'error')
  const unsent = fileCount > 0 || checklistWaiting || noteWaiting
  useUnsavedLeaveGuard(
    () => unsent,
    (proceed) => setLeave(() => proceed),
  )

  return (
    <UnsavedChangesDialog
      open={leave !== null && unsent}
      onOpenChange={(open) => !open && setLeave(null)}
      onDiscard={() => {
        setLeave(null)
        leave?.()
      }}
    />
  )
}
