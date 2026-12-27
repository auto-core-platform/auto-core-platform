import { useCallback, useState } from 'react'
import { useDunningProposal } from '@/api/dunning'
import { useDunningApproval } from './use-dunning-approval'

/** The proposal of one legal entity, what was deselected in it, and its approval. */
export function useProposalRun(legalEntityId: string) {
  // The proposal is only computed once someone asked for it.
  const [requested, setRequested] = useState(false)
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(new Set())
  const query = useDunningProposal(legalEntityId, requested)
  const approval = useDunningApproval(() => {
    setDeselected(new Set())
    void query.refetch()
  })

  const createProposal = useCallback(() => {
    setDeselected(new Set())
    approval.reset()
    setRequested(true)
    if (requested) void query.refetch()
  }, [approval, query, requested])

  const toggle = (ids: readonly string[], selected: boolean) =>
    setDeselected((current) => {
      const next = new Set(current)
      for (const id of ids) {
        if (selected) next.delete(id)
        else next.add(id)
      }
      return next
    })

  return { query, requested, approval, deselected, toggle, createProposal }
}
