import { describe, expect, it } from 'vitest'

import { setupStatus } from '@/features/onboarding-checklist/setup-status.test-fixture'
import { SETUP_STEP_IDS } from '@/features/onboarding-checklist/onboarding-checklist-config'
import { buildSetupStatus } from './settings-setup-status'

describe('buildSetupStatus (AUT-1660, AUT-3229)', () => {
  it('shows the shared steps with direct links and hints for the open spots', () => {
    const status = buildSetupStatus(
      setupStatus(['site'], {
        incompleteLegalEntityIds: ['b'],
        unmappedLegalEntityIds: ['a', 'b'],
        sitesWithoutMembers: 1,
      }),
    )
    expect(status.steps.map((step) => step.id)).toEqual(SETUP_STEP_IDS)
    expect(status.steps.filter((step) => step.done).map((step) => step.id)).toEqual(['site'])
    expect(status.hints['legal-entities']).toMatchObject({ count: 1, href: '/settings/legal-entities?entity=b' })
    expect(status.hints.sites).toMatchObject({ count: 1, href: '/settings/sites' })
    expect(status.hints.finance).toMatchObject({
      count: 2,
      href: '/settings/finance?subtab=accounting-export&legalEntityId=a',
    })
  })

  it('shows no hints when everything is complete', () => {
    const status = buildSetupStatus(setupStatus(SETUP_STEP_IDS))
    expect(status.steps.every((step) => step.done)).toBe(true)
    expect(status.hints).toEqual({})
  })

  it('shows nothing while the status is not loaded', () => {
    expect(buildSetupStatus(undefined)).toEqual({ steps: [], hints: {}, unmappedTaxRates: [] })
  })
})
