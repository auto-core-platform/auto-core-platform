import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import type { TaskLineItem } from './TaskLineItemEditor'

interface RefusedLineDrafts {
  /** Lines per task that the server refused because the order total passes the cap (AUT-2495). */
  drafts: Record<string, TaskLineItem[]>
  setDraft: (taskId: string, items: TaskLineItem[] | null) => void
}

const RefusedLineDraftsContext = createContext<RefusedLineDrafts>({ drafts: {}, setDraft: () => undefined })

/** Keeps the refused lines next to the order, so they outlive collapsing the task; totals and checkout still use the saved lines. */
export function RefusedLineDraftsProvider({ children }: { children: ReactNode }) {
  const [drafts, setDrafts] = useState<Record<string, TaskLineItem[]>>({})
  const value = useMemo<RefusedLineDrafts>(
    () => ({
      drafts,
      setDraft: (taskId, items) =>
        setDrafts((previous) => {
          if (!items && !(taskId in previous)) return previous
          const next = { ...previous }
          if (items) next[taskId] = items
          else delete next[taskId]
          return next
        }),
    }),
    [drafts],
  )
  return <RefusedLineDraftsContext.Provider value={value}>{children}</RefusedLineDraftsContext.Provider>
}

export function useRefusedLineDrafts(): RefusedLineDrafts {
  return useContext(RefusedLineDraftsContext)
}
