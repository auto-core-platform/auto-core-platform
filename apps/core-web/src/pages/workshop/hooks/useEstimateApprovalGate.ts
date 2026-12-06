import { createContext, useCallback, useContext, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  fetchWorkshopOrderEstimate,
  workshopEstimateKeys,
  type WorkshopEstimate,
  type WorkshopEstimateVersionSummary,
} from '@/api/workshop-estimates'

export interface EstimateApprovalPrompt {
  orderId: string
  estimateNumber: string
  /** Status of the newest version, or null when the estimate could not be read. */
  status: string | null
  /** The newest version when it is SENT, i.e. the one whose decision can be recorded now. */
  recordableVersion: WorkshopEstimateVersionSummary | null
  /** Repeats the blocked step: with the advisor's reason, or without one once the approval is recorded. */
  resume: (reason?: string) => Promise<void>
}

/** The estimate that stands in the way: one that exists and has no approved version. */
function unapprovedEstimate(estimate: WorkshopEstimate | null): WorkshopEstimate | null {
  const versions = estimate?.versions ?? []
  if (!estimate || versions.length === 0) return null
  return versions.some((version) => version.status === 'APPROVED') ? null : estimate
}

function promptFor(
  orderId: string,
  estimateNumber: string,
  estimate: WorkshopEstimate | null,
  resume: EstimateApprovalPrompt['resume'],
): EstimateApprovalPrompt {
  const latest = estimate?.versions?.at(-1) ?? null
  return {
    orderId,
    estimateNumber: estimate?.estimate_number ?? estimateNumber,
    status: latest?.status ?? null,
    recordableVersion: latest?.status === 'SENT' ? latest : null,
    resume,
  }
}

/** AUT-2023: the open "estimate not approved" question, shared by every place that completes or invoices an order. */
export function useEstimateApprovalGate() {
  const queryClient = useQueryClient()
  const [prompt, setPrompt] = useState<EstimateApprovalPrompt | null>(null)
  const [recording, setRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  /** Orders the advisor already continued for with a reason; the backend does not ask again for them. */
  const acknowledged = useRef(new Set<string>())

  const loadEstimate = useCallback(
    async (orderId: string): Promise<WorkshopEstimate | null> => {
      try {
        const estimate = await fetchWorkshopOrderEstimate(orderId)
        // The estimate card of the page shows the same, freshly read value.
        queryClient.setQueryData(workshopEstimateKeys.order(orderId), estimate)
        return estimate
      } catch {
        return null
      }
    },
    [queryClient],
  )

  /** The server refused with 409: show the question for that order. */
  const request = useCallback(
    async (input: { orderId: string; estimateNumber: string; resume: EstimateApprovalPrompt['resume'] }) => {
      const estimate = await loadEstimate(input.orderId)
      setPrompt(promptFor(input.orderId, input.estimateNumber, estimate, input.resume))
    },
    [loadEstimate],
  )

  /**
   * Asks before the request is sent, from the estimate the page already knows, so the server's 409 stays a backstop.
   * Resolves true when the question is shown (the caller stops and waits for `resume`).
   */
  const intercept = useCallback(
    async (orderId: string, resume: EstimateApprovalPrompt['resume']): Promise<boolean> => {
      if (acknowledged.current.has(orderId)) return false
      const estimate = unapprovedEstimate(await loadEstimate(orderId))
      if (!estimate) return false
      setPrompt(promptFor(orderId, estimate.estimate_number, estimate, resume))
      return true
    },
    [loadEstimate],
  )

  const dismiss = useCallback(() => {
    setPrompt(null)
    setRecording(false)
  }, [])

  const proceed = useCallback(
    async (reason: string) => {
      if (!prompt) return
      setBusy(true)
      try {
        acknowledged.current.add(prompt.orderId)
        await prompt.resume(reason)
        setPrompt(null)
      } finally {
        setBusy(false)
      }
    },
    [prompt],
  )

  /** The approval was recorded in the decision dialog: the blocked step runs again, now without a reason. */
  const recorded = useCallback(async () => {
    const current = prompt
    setPrompt(null)
    setRecording(false)
    await current?.resume()
  }, [prompt])

  return {
    prompt,
    recording,
    busy,
    request,
    intercept,
    dismiss,
    proceed,
    recorded,
    startRecording: () => setRecording(true),
    cancelRecording: () => setRecording(false),
  }
}

export type EstimateApprovalGate = ReturnType<typeof useEstimateApprovalGate>

/** The gate of the app shell, or undefined outside it (then a refusal shows as a plain error toast). */
export const EstimateApprovalContext = createContext<EstimateApprovalGate | undefined>(undefined)

export function useEstimateApprovalContext(): EstimateApprovalGate | undefined {
  return useContext(EstimateApprovalContext)
}
