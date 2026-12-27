import type { TenantSetupStatus } from '@/api/tenant-setup'
import { SETUP_STEP_IDS } from './onboarding-checklist-config'

/** Status with the given steps done; `extra` sets the ids, rates and counts behind the open ones. */
export function setupStatus(
  done: readonly (keyof TenantSetupStatus['steps'])[] = [],
  extra: Partial<TenantSetupStatus> = {},
): TenantSetupStatus {
  const steps = Object.fromEntries(SETUP_STEP_IDS.map((id) => [id, done.includes(id)])) as TenantSetupStatus['steps']
  return {
    steps,
    doneCount: done.length,
    totalCount: SETUP_STEP_IDS.length,
    nextStep: SETUP_STEP_IDS.find((id) => !steps[id]) ?? null,
    incompleteLegalEntityIds: [],
    unmappedLegalEntityIds: [],
    unmappedTaxRates: [],
    sitesWithoutMembers: 0,
    ...extra,
  }
}
