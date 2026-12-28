import type { ReactNode } from 'react'
import { Link, type To } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'
import { useWorkshopOrderEstimate } from '@/api/workshop-estimates'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import type { WorkshopOrder } from '@/api/types'
import { DocumentNextStep } from '@/components/document/DocumentNextStep'
import { CHECKOUT_FOOTER_ID, focusCheckout } from '@/components/workshop/EstimateNextSteps'
import { useOrderMechanicFindings } from '@/components/workshop/MechanicFindingAdvisorPanel'
import { Button } from '@/components/ui/button'
import { deriveNextStep, type NextStep } from '@/features/workshop/next-step'
import { usePartSupplyState } from '@/features/part-supply/part-supply-context'
import { supplyHeadline, type SupplyHeadline } from '@/features/part-supply/supply-headline'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { formatCurrency, formatInvoiceNumber } from '@/lib/format'
import { formatDayMonth } from '@/lib/format/display'

/** A second click on a hash link whose hash is already set does not navigate; scroll to the target again instead. */
function scrollIfSameHash(to: To) {
  if (typeof to === 'string' || !to.hash || to.hash !== window.location.hash) return
  document.getElementById(to.hash.slice(1))?.scrollIntoView({ block: 'start' })
}

function SecondaryLink({ to, children, testId }: { to: To; children: ReactNode; testId: string }) {
  return (
    <Button asChild variant="link" size="sm" className="h-auto px-0">
      <Link to={to} data-testid={testId} onClick={() => scrollIfSameHash(to)}>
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

type Line = { text: string; since?: Date | null; action?: ReactNode; tone?: 'danger' }
type Translate = TFunction<'workshop'>
type StepOf<K extends NextStep['kind']> = Extract<NextStep, { kind: K }>

function checkInAction(t: Translate, checkInHref: string | null): ReactNode {
  if (!checkInHref) return null
  return (
    <SecondaryLink to={checkInHref} testId="next-step-action">
      {t('nextStep.checkInOpenAction')}
    </SecondaryLink>
  )
}

/** An in-page jump, not an action: a link to the footer that also focuses its primary button. */
function billingAction(t: Translate): ReactNode {
  return (
    <Button asChild variant="link" size="sm" className="h-auto px-0">
      <a
        href={`#${CHECKOUT_FOOTER_ID}`}
        data-testid="next-step-action"
        onClick={(event) => {
          event.preventDefault()
          focusCheckout()
        }}
      >
        {t('nextStep.readyForBillingAction')}
      </a>
    </Button>
  )
}

/** One link per open draft; members without invoice access only read the line. */
function DraftLinks({ drafts }: Pick<StepOf<'OPEN_DRAFTS'>, 'drafts'>) {
  const { t } = useTranslation(['workshop', 'enums'])
  return (
    <span className="flex flex-wrap gap-x-3">
      {drafts.map((draft) => (
        <SecondaryLink key={draft.id} to={`/sales/invoices/${draft.id}`} testId="next-step-action">
          {t('workshop:costBearers.openDraft', {
            number: formatInvoiceNumber(draft),
            bearer: t(`enums:costBearer.${draft.cost_bearer ?? 'CUSTOMER'}`),
          })}
        </SecondaryLink>
      ))}
    </span>
  )
}

/** "Wartet auf 1 Teil · 24.12.", red when that day is overdue or after the promised pickup (AUT-3297). */
function partsMissingLine(t: Translate, count: number, { supply, language }: LineContext): Line {
  const parts = [
    t('nextStep.partsMissing', { count }),
    supply?.date ? formatDayMonth(supply.date, language) : null,
    supply?.warning ? t(`partSupply.${supply.warning}`) : null,
  ]
  return { text: parts.filter(Boolean).join(' · '), tone: supply?.warning ? 'danger' : undefined }
}

/** Sentence and (secondary) action per step kind. The page footer keeps the primary action. */
/** What the line may link to for this member: the check-in path, and whether the footer offers checkout at all. */
type LineContext = { checkInHref: string | null; canCheckout: boolean; supply: SupplyHeadline | null; language: string }

const LINES: { [K in NextStep['kind']]: (t: Translate, step: StepOf<K>, context: LineContext) => Line } = {
  OPEN_DRAFTS: (t, step, { canCheckout }) => ({
    text: t('nextStep.openDrafts', { count: step.drafts.length }),
    action: canCheckout ? <DraftLinks drafts={step.drafts} /> : null,
  }),
  CHECK_IN_OPEN: (t, _step, { checkInHref }) => ({ text: t('nextStep.checkInOpen'), action: checkInAction(t, checkInHref) }),
  AWAITING_APPROVAL: (t, step) => ({ text: t('nextStep.awaitingApproval'), since: step.since, action: estimateAction(t, step.estimateVersion) }),
  // Links the latest version: that is where a supplement for the extra costs is prepared and sent.
  OVER_APPROVAL: (t, step) => ({
    text: t('nextStep.overApproval', { amount: formatCurrency(step.amount) }),
    action: estimateAction(t, step.estimateVersion),
  }),
  CAR_WITH_CUSTOMER: (t, step) => ({ text: t(step.call ? 'carAway.callCustomer' : 'carAway.markShort') }),
  OPEN_FINDING: (t, step) => ({ text: t('nextStep.openFinding', { count: step.count }) }),
  WAITING_CUSTOMER: (t, step) => ({ text: t('nextStep.waitingForCustomer'), since: step.since }),
  PARTS_MISSING: (t, step, context) => partsMissingLine(t, step.count, context),
  PARTS_TO_PICK: (t, step) => ({ text: t('nextStep.partsToPick', { count: step.count }) }),
  PARTS_OPEN: (t, step) => ({ text: t('nextStep.partsOpen', { count: step.count }) }),
  // Without checkout in the footer (e.g. mechanics) the line has no jump, there is nothing to land on.
  READY_FOR_BILLING: (t, _step, { canCheckout }) => ({ text: t('nextStep.readyForBilling'), action: canCheckout ? billingAction(t) : null }),
  WORK_RUNNING: (t, step) => ({ text: t('nextStep.workRunning', { done: step.done, total: step.total }) }),
  NO_TASKS: (t) => ({ text: t('nextStep.noTasks') }),
  WAITING_FOR_ARRIVAL: (t) => ({ text: t('nextStep.waitingForArrival') }),
  WAITING_TO_START: (t) => ({ text: t('nextStep.waitingToStart') }),
}

function lineOf(t: Translate, step: NextStep, context: LineContext): Line {
  return (LINES[step.kind] as (t: Translate, step: NextStep, context: LineContext) => Line)(t, step, context)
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
  const { t, i18n } = useTranslation('workshop')
  const access = useAccess()
  const supplyState = usePartSupplyState()
  const missingPartLineIds = supplyState?.missingLineIds ?? null
  // Without the right to read findings nothing is requested; a failed read shows no finding step.
  const findings = useOrderMechanicFindings(can(access, 'workshop.finding.read') ? order.id : null)
  const openFindings = (findings.data ?? []).filter((finding) => finding.status === 'PENDING').length
  const step = deriveNextStep({ order, estimate, checkInOpen, openFindings, missingPartLineIds })
  // Waits for the findings so the line does not jump.
  if (findings.isLoading || !step) return null
  const line = lineOf(t, step, {
    checkInHref,
    canCheckout: canOpenBackOfficeDetail(access),
    supply: supplyState && missingPartLineIds ? supplyHeadline(missingPartLineIds, supplyState.lines) : null,
    language: i18n.language,
  })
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
