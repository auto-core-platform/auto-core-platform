import { useEffect, useRef } from 'react'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'

/**
 * The create-draft button is replaced by "Rechnung ausstellen": once that button exists after a draft was
 * created on this page, it takes focus (AUT-2614 R25). Focus the user moved elsewhere is left alone.
 */
export function useFocusIssueAfterDraft({
  issueVisible,
  createDraftPending,
  retryKey,
}: {
  issueVisible: boolean
  createDraftPending: boolean
  retryKey: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const draftCreatedHere = useRef(false)
  useEffect(() => {
    if (createDraftPending) draftCreatedHere.current = true
  }, [createDraftPending])
  useEffect(() => {
    if (!issueVisible || !draftCreatedHere.current) return
    const active = document.activeElement
    if (active && active !== document.body && active.id !== 'main-content') return
    const next = containerRef.current?.querySelector<HTMLElement>(
      `[data-action-id="${ENTITY_ACTION_IDS.workOrderIssueInvoice}"]:not([disabled])`,
    )
    if (!next) return
    draftCreatedHere.current = false
    next.focus({ preventScroll: true })
  }, [issueVisible, retryKey])
  return containerRef
}
