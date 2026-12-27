import { useState } from 'react'
import type { SaveState } from '../types'
import { MechanicTaskInspectionChecklist } from './MechanicTaskInspectionChecklist'
import { UnsentInputGuard } from './UnsentInputGuard'

type GuardedInspectionChecklistProps = {
  taskId: string
  hasChecklist: boolean
  readOnly: boolean
  /** Files waiting for the connection. */
  fileCount: number
  noteState: SaveState
}

/** The §57a checklist of a task, plus the leave prompt for everything on the page that still waits (AUT-3198). */
export function GuardedInspectionChecklist({ taskId, hasChecklist, readOnly, fileCount, noteState }: GuardedInspectionChecklistProps) {
  const [checklistWaiting, setChecklistWaiting] = useState(false)

  return (
    <>
      <UnsentInputGuard fileCount={fileCount} checklistWaiting={checklistWaiting} noteState={noteState} />
      {hasChecklist && (
        <MechanicTaskInspectionChecklist taskId={taskId} readOnly={readOnly} onWaitingChange={setChecklistWaiting} />
      )}
    </>
  )
}
