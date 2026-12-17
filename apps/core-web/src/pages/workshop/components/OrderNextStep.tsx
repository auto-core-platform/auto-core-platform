import type { ReactNode } from 'react'
import { Link, type To } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useAccess } from '@/access/use-access'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'
import { useWorkshopOrderEstimate } from '@/api/workshop-estimates'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import type { WorkshopOrder } from '@/api/types'
import { DocumentNextStep } from '@/components/document/DocumentNextStep'
import { focusCheckout } from '@/components/workshop/EstimateNextSteps'
import { Button } from '@/components/ui/button'
import { deriveNextStep, type NextStep } from '@/features/workshop/next-step'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { formatCurrency } from '@/lib/format'

function SecondaryLink({ to, children, testId }: { to: To; children: ReactNode; testId: string }) {
  return (
    <Button asChild variant="link" size="sm" className="h-auto px-0">
      <Link to={to} data-testid={testId}>
        {children}
      </Link>
    </Button>
  )
}

function estimateAction(t: TFunction<'workshop'>, version: number | null): ReactNode {
  if (version === null) return null
  return (
    <SecondaryLink to={{ hash: `#estimate-version-${version}` }} testId="next-step-action">
      {t('nextStep.estimateAction')}
    </SecondaryLink>
  )
}

type Line = { text: string; since?: Date | null; action?: ReactNode }

/** Maps a derived step to its sentence and (secondary) action. The page footer keeps the primary action. */
function lineOf(t: TFunction<'workshop'>, step: NextStep, checkInHref: string | null): Line {
  switch (step.kind) {
    case 'CHECK_IN_OPEN':
      return {
        text: t('nextStep.checkInOpen'),
        action: checkInHref ? (
          <SecondaryLink to={checkInHref} testId="next-step-action">
            {t('nextStep.checkInOpenAction')}
          </SecondaryLink>
        ) : null,
      }
    case 'AWAITING_APPROVAL':
      return { text: t('nextStep.awaitingApproval'), since: step.since, action: estimateAction(t, step.estimateVersion) }
    case 'OVER_APPROVAL':
      return {
        text: t('nextStep.overApproval', { amount: formatCurrency(step.amount) }),
        action: estimateAction(t, step.estimateVersion),
      }
    case 'PARTS_MISSING':
      return { text: t('nextStep.partsMissing', { count: step.count }) }
    case 'READY_FOR_BILLING':
      return {
        text: t('nextStep.readyForBilling'),
        action: (
          <Button variant="link" size="sm" className="h-auto px-0" onClick={focusCheckout} data-testid="next-step-action">
            {t('nextStep.readyForBillingAction')}
          </Button>
        ),
      }
    case 'WORK_RUNNING':
      return { text: t('nextStep.workRunning', { done: step.done, total: step.total }) }
    case 'NO_TASKS':
      return { text: t('nextStep.noTasks') }
    case 'WAITING_FOR_ARRIVAL':
      return { text: t('nextStep.waitingForArrival') }
    case 'WAITING_TO_START':
      return { text: t('nextStep.waitingToStart') }
  }
}

function NextStepLine({
  order,
  estimate,
  checkInOpen,
  checkInHref,
}: {
  order: WorkshopOrder
  estimate: WorkshopEstimate | null | undefined
  checkInOpen: boolean
  checkInHref: string | null
}) {
  const { t } = useTranslation('workshop')
  const step = deriveNextStep({ order, estimate, checkInOpen })
  if (!step) return null
  const line = lineOf(t, step, checkInHref)
  return <DocumentNextStep label={t('nextStep.label')} data-testid="order-next-step" {...line} />
}

/** Reads the check-in once the order is in Annahme or In Arbeit; waits for it so the line does not flicker. */
function WithCheckIn({ order, estimate, checkInHref }: { order: WorkshopOrder; estimate: WorkshopEstimate | null | undefined; checkInHref: string | null }) {
  const { data, isSuccess, isError } = useWorkshopCheckIn(order.id, Boolean(checkInHref))
  if (checkInHref && !isSuccess && !isError) return null
  const checkInOpen = Boolean(checkInHref) && isSuccess && data?.status !== 'COMPLETED'
  return <NextStepLine order={order} estimate={estimate} checkInOpen={checkInOpen} checkInHref={checkInHref} />
}

function WithEstimate({ order, checkInHref }: { order: WorkshopOrder; checkInHref: string | null }) {
  const { data: estimate, isLoading } = useWorkshopOrderEstimate(order.id)
  if (isLoading) return null
  return <WithCheckIn order={order} estimate={estimate} checkInHref={checkInHref} />
}

/**
 * The "Nächster Schritt" line of the work order header (AUT-2720): what happens next and the matching secondary action.
 * Estimate data is read only for members who manage estimates, like the footer's over-approval hint.
 */
export function OrderNextStep({ order, checkInHref }: { order: WorkshopOrder; checkInHref: string | null }) {
  const access = useAccess()
  if (!canManageWorkshopEstimates(access)) return <WithCheckIn order={order} estimate={null} checkInHref={checkInHref} />
  return <WithEstimate order={order} checkInHref={checkInHref} />
}
