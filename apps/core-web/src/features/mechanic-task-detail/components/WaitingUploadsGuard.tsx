import { useState } from 'react'
import { UnsavedChangesDialog } from '@/components/hr/UnsavedChangesDialog'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'

/** While files wait for the connection, leaving or reloading would lose them, so it asks first (AUT-3198). */
export function WaitingUploadsGuard({ count }: { count: number }) {
  const [leave, setLeave] = useState<(() => void) | null>(null)
  useUnsavedLeaveGuard(
    () => count > 0,
    (proceed) => setLeave(() => proceed),
  )

  return (
    <UnsavedChangesDialog
      open={leave !== null && count > 0}
      onOpenChange={(open) => !open && setLeave(null)}
      onDiscard={() => {
        setLeave(null)
        leave?.()
      }}
    />
  )
}
