import { useQueries } from '@tanstack/react-query'
import { fetchWithAuth } from '@/api/client'
import { ONBOARDING_CHECKLIST_STEPS, type OnboardingChecklistStep } from './onboarding-checklist-config'

type StepId = OnboardingChecklistStep['id']

const STEP_LIST_PATHS: Record<StepId, string> = {
  customers: '/api/customers',
  vehicles: '/api/vehicles',
  inventory: '/api/inventory',
  'workshop-order': '/api/workshop/orders',
}

export type OnboardingChecklistProgress = {
  /** False until every step check has settled, so the card never flashes for tenants that are already set up. */
  settled: boolean
  doneIds: ReadonlySet<StepId>
  doneCount: number
  allDone: boolean
}

/** One row of the list is enough to know a step is done; the tenant scope is applied by the API. */
async function hasAnyRow(path: string): Promise<boolean> {
  const response = await fetchWithAuth(`${path}?page=1&pageSize=1`)
  if (!response.ok) throw new Error(`Failed to check onboarding step ${path}`)
  const body = (await response.json()) as { data?: unknown[] }
  return Array.isArray(body.data) && body.data.length > 0
}

export function useOnboardingChecklistProgress(tenantId: string, enabled: boolean): OnboardingChecklistProgress {
  const results = useQueries({
    queries: ONBOARDING_CHECKLIST_STEPS.map((step) => ({
      queryKey: ['onboarding-checklist', 'step', tenantId, step.id] as const,
      queryFn: () => hasAnyRow(STEP_LIST_PATHS[step.id]),
      enabled,
      retry: false,
      staleTime: 30_000,
    })),
  })
  const doneIds = new Set<StepId>()
  ONBOARDING_CHECKLIST_STEPS.forEach((step, index) => {
    if (results[index]?.data === true) doneIds.add(step.id)
  })
  // A failed check counts as "not done" so a network error never hides the card.
  const settled = results.every((result) => result.isSuccess || result.isError)
  return { settled, doneIds, doneCount: doneIds.size, allDone: doneIds.size === ONBOARDING_CHECKLIST_STEPS.length }
}
