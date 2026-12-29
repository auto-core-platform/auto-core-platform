import type { TFunction } from 'i18next'
import type { SupplyHeadline } from '@/features/part-supply/supply-headline'
import { formatCurrency } from '@/lib/format'
import { formatDayMonth } from '@/lib/format/display'
import type { NextStep } from './next-step'

type Translate = TFunction<'workshop'>
type StepOf<K extends NextStep['kind']> = Extract<NextStep, { kind: K }>
type TextContext = { supply: SupplyHeadline | null; language: string }

/** "Wartet auf 1 Teil · 24.12.", with a warning when that day is overdue or after the promised pickup (AUT-3297). */
function partsMissing(t: Translate, { count }: StepOf<'PARTS_MISSING'>, { supply, language }: TextContext): string {
  return [
    t('nextStep.partsMissing', { count }),
    supply?.date ? formatDayMonth(supply.date, language) : null,
    supply?.warning ? t(`partSupply.${supply.warning}`) : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

const TEXTS: { [K in NextStep['kind']]: (t: Translate, step: StepOf<K>, context: TextContext) => string } = {
  OPEN_DRAFTS: (t, step) => t('nextStep.openDrafts', { count: step.drafts.length }),
  CHECK_IN_OPEN: (t) => t('nextStep.checkInOpen'),
  AWAITING_APPROVAL: (t) => t('nextStep.awaitingApproval'),
  OVER_APPROVAL: (t, step) => t('nextStep.overApproval', { amount: formatCurrency(step.amount) }),
  CAR_WITH_CUSTOMER: (t, step) => t(step.call ? 'carAway.callCustomer' : 'carAway.markShort'),
  OPEN_FINDING: (t, step) => t('nextStep.openFinding', { count: step.count }),
  WAITING_CUSTOMER: (t) => t('nextStep.waitingForCustomer'),
  PARTS_MISSING: partsMissing,
  PARTS_TO_PICK: (t, step) => t('nextStep.partsToPick', { count: step.count }),
  PARTS_OPEN: (t, step) => t('nextStep.partsOpen', { count: step.count }),
  READY_FOR_BILLING: (t) => t('nextStep.readyForBilling'),
  FINISH_PENDING: (t) => t('nextStep.finishPending'),
  WORK_RUNNING: (t, step) => t('nextStep.workRunning', { done: step.done, total: step.total }),
  NO_TASKS: (t) => t('nextStep.noTasks'),
  WAITING_FOR_ARRIVAL: (t) => t('nextStep.waitingForArrival'),
  WAITING_TO_START: (t) => t('nextStep.waitingToStart'),
}

/** The next step of a work order in a few words: what the order waits for, beside its main action. */
export function nextStepText(t: Translate, step: NextStep, context: TextContext): string {
  return (TEXTS[step.kind] as (t: Translate, step: NextStep, context: TextContext) => string)(t, step, context)
}
