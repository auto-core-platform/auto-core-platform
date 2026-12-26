import { useState } from 'react'
import { generateId } from '@/lib/id'

/** One idempotency key per opened dialog: a repeated request of that dialog books once. */
export function useDialogKey(open: boolean): string {
  const [dialog, setDialog] = useState(() => ({ open, key: generateId() }))
  if (dialog.open !== open) {
    setDialog({ open, key: open ? generateId() : dialog.key })
  }
  return dialog.key
}
