import type { TenantSetupStatus, TenantSetupStepId } from '@/api/tenant-setup'
import { getSetupStepPath, SETUP_STEP_IDS } from '@/features/onboarding-checklist/onboarding-checklist-config'

export type SetupStep = { id: TenantSetupStepId; done: boolean; href: string }

export type TileHint =
  | { kind: 'legalEntitiesIncomplete'; count: number; href: string }
  | { kind: 'sitesWithoutMembers'; count: number; href: string }
  | { kind: 'accountingIncomplete'; count: number; href: string }

export type SetupStatus = {
  steps: SetupStep[]
  hints: Partial<Record<'legal-entities' | 'sites' | 'finance', TileHint>>
  /** Tax rates without an account, for the line under the accounting step. */
  unmappedTaxRates: readonly string[]
}

/** Steps and tile hints of the shared setup list; nothing until the status is loaded. */
export function buildSetupStatus(status: TenantSetupStatus | undefined): SetupStatus {
  if (!status) return { steps: [], hints: {}, unmappedTaxRates: [] }
  const steps = SETUP_STEP_IDS.map((id) => ({ id, done: status.steps[id], href: getSetupStepPath(id, status) }))
  const hints: SetupStatus['hints'] = {}
  if (status.incompleteLegalEntityIds.length > 0) {
    hints['legal-entities'] = {
      kind: 'legalEntitiesIncomplete',
      count: status.incompleteLegalEntityIds.length,
      href: getSetupStepPath('company', status),
    }
  }
  if (status.sitesWithoutMembers > 0) {
    hints.sites = {
      kind: 'sitesWithoutMembers',
      count: status.sitesWithoutMembers,
      href: getSetupStepPath('team', status),
    }
  }
  if (status.unmappedLegalEntityIds.length > 0) {
    hints.finance = {
      kind: 'accountingIncomplete',
      count: status.unmappedLegalEntityIds.length,
      href: getSetupStepPath('accounting', status),
    }
  }
  return { steps, hints, unmappedTaxRates: status.unmappedTaxRates }
}
