import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'

export const SETUP_STEP_IDS = ['company', 'site', 'team', 'workstations', 'accounting', 'firstOrder', 'firstInvoice'] as const
export type SetupStepId = (typeof SETUP_STEP_IDS)[number]

/** `/api/tenant-setup/status` (AUT-3229) with the given steps done. */
export function mockSetupStatus(done: readonly SetupStepId[] = [], extra: Record<string, unknown> = {}) {
  const steps = Object.fromEntries(SETUP_STEP_IDS.map((id) => [id, done.includes(id)]))
  return {
    steps,
    doneCount: done.length,
    totalCount: SETUP_STEP_IDS.length,
    nextStep: SETUP_STEP_IDS.find((id) => !done.includes(id)) ?? null,
    incompleteLegalEntityIds: [] as string[],
    unmappedLegalEntityIds: [] as string[],
    unmappedTaxRates: [] as string[],
    sitesWithoutMembers: 0,
    ...extra,
  }
}

export async function routeSetupStatus(page: Page, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-setup/status'), (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

/** For specs that are not about the setup checklist: nothing left to do, so it stays away. */
export async function mockSetupDone(page: Page) {
  await routeSetupStatus(page, mockSetupStatus(SETUP_STEP_IDS))
}
