import { createContext, useCallback, useContext, useState } from 'react'

export interface EstimateApprovalPrompt {
  estimateNumber: string
  /** Repeats the blocked step, now with the advisor's reason. */
  resume: (reason: string) => Promise<void>
}

/** AUT-2023: the open "estimate not approved" question of the order, shared by task completion and invoicing. */
export function useEstimateApprovalGate() {
  const [prompt, setPrompt] = useState<EstimateApprovalPrompt | null>(null)
  const [busy, setBusy] = useState(false)

  const request = useCallback((next: EstimateApprovalPrompt) => setPrompt(next), [])
  const dismiss = useCallback(() => setPrompt(null), [])
  const proceed = useCallback(
    async (reason: string) => {
      if (!prompt) return
      setBusy(true)
      try {
        await prompt.resume(reason)
        setPrompt(null)
      } finally {
        setBusy(false)
      }
    },
    [prompt],
  )

  return { prompt, busy, request, dismiss, proceed }
}

export type EstimateApprovalGate = ReturnType<typeof useEstimateApprovalGate>

/** The gate of the order page, or undefined outside it (then a refusal shows as a plain error toast). */
export const EstimateApprovalContext = createContext<EstimateApprovalGate | undefined>(undefined)

export function useEstimateApprovalContext(): EstimateApprovalGate | undefined {
  return useContext(EstimateApprovalContext)
}
