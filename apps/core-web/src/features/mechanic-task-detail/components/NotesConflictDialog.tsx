import { OrderFieldConflictDialog } from '@/pages/workshop/components/OrderFieldConflictDialog'
import type { NotesConflict } from '../hooks/useNotesConflict'

type Props = {
  conflict: NotesConflict | null
  /** The text in the field. */
  mine: string
  /** `value` is saved over the newer notes; undefined keeps them. */
  onResolve: (value: string | undefined) => void
}

/** Both versions of the mechanic notes after they changed elsewhere (AUT-4382). */
export function NotesConflictDialog({ conflict, mine, onResolve }: Props) {
  return (
    <OrderFieldConflictDialog
      conflict={conflict ? { field: 'mechanicNotes', ...conflict, mine } : undefined}
      onResolve={(_conflict, value) => onResolve(value ?? undefined)}
    />
  )
}
