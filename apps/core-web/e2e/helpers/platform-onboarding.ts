export const ONBOARDING_STEP_IDS = ['adminInvited', 'legalEntity', 'site', 'financeSettings', 'firstData'] as const
export type OnboardingStepId = (typeof ONBOARDING_STEP_IDS)[number]

/** Mock `onboarding` block of a platform tenant (AUT-1512) with the given steps done. */
export function mockOnboarding(done: OnboardingStepId[] = []) {
  const steps = Object.fromEntries(ONBOARDING_STEP_IDS.map((id) => [id, done.includes(id)])) as Record<
    OnboardingStepId,
    boolean
  >
  return {
    steps,
    doneCount: done.length,
    totalCount: ONBOARDING_STEP_IDS.length,
    nextStep: ONBOARDING_STEP_IDS.find((id) => !steps[id]) ?? null,
  }
}
