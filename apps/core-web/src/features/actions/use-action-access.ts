import { useAccess } from '@/access/use-access'
import type { Access } from '@/access/access'

/** The member's effective access, the gate of every registry action (page button, row menu and Cmd+K). */
export function useActionAccess(): Access {
  return useAccess()
}
