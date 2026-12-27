import { SETUP_STEP_IDS, type SetupStepId } from '../utils/tenant-setup-mock'

export const ONBOARDING_STEP_IDS = SETUP_STEP_IDS
export type OnboardingStepId = SetupStepId

/** Mock `onboarding` block of a platform tenant (AUT-1512, AUT-3229) with the given steps done. */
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
