import { useState } from 'react'
import { UnsavedChangesDialog } from '@/components/hr/UnsavedChangesDialog'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'

/** Mounted while files wait for the connection: leaving or reloading would lose them, so it asks first (AUT-3198). */
export function WaitingUploadsGuard() {
  const [leave, setLeave] = useState<(() => void) | null>(null)
  useUnsavedLeaveGuard(
    () => true,
    (proceed) => setLeave(() => proceed),
  )

  return (
    <UnsavedChangesDialog
      open={leave !== null}
      onOpenChange={(open) => !open && setLeave(null)}
      onDiscard={() => {
        setLeave(null)
        leave?.()
      }}
    />
  )
}
