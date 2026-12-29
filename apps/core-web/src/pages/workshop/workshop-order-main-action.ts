import type { NextStep } from '@/features/workshop/next-step'

/** What the one button at the end of the work order does. */
export type WorkshopMainActionKind =
  | 'accept'
  | 'checkIn'
  | 'carArrival'
  | 'addTask'
  | 'openApproval'
  | 'finish'
  | 'checkout'
  | 'openInvoice'

/** What this member may do; a step they may not take is never offered as the main action. */
export interface WorkshopMainActionRights {
  accept: boolean
  checkIn: boolean
  updateOrder: boolean
  /** Add tasks and set them to done. */
  tasks: boolean
  estimate: boolean
  billing: boolean
}

export interface WorkshopMainActionInput {
  status: string
  /** `deriveNextStep` of the order. */
  step: NextStep | null
  /** The order is invoiced and its invoice can be opened. */
  invoiceOpenable: boolean
  openTaskCount: number
  rights: WorkshopMainActionRights
}

function invoiced({ invoiceOpenable, rights }: WorkshopMainActionInput): WorkshopMainActionKind | null {
  if (!rights.billing) return null
  return invoiceOpenable ? 'openInvoice' : 'checkout'
}

/** AUT-3886: with declined work, an unfinished order can have every task done; it is finished all the same. */
function hasWorkToFinish({ step, openTaskCount }: WorkshopMainActionInput): boolean {
  return openTaskCount > 0 || step?.kind === 'FINISH_PENDING'
}

/** Annahme and work: the step the order waits for, else finishing it. */
function inWorkshop(input: WorkshopMainActionInput): WorkshopMainActionKind | null {
  const { status, step, rights } = input
  switch (step?.kind) {
    case 'CHECK_IN_OPEN':
      if (status === 'INTAKE' && rights.checkIn) return 'checkIn'
      break
    case 'CAR_WITH_CUSTOMER':
      return rights.updateOrder ? 'carArrival' : null
    case 'AWAITING_APPROVAL':
    case 'OVER_APPROVAL':
      if (rights.estimate) return 'openApproval'
      break
    default:
      break
  }
  if (rights.tasks && hasWorkToFinish(input)) return 'finish'
  if (step?.kind === 'READY_FOR_BILLING' || !rights.tasks) return rights.billing ? 'checkout' : null
  return 'addTask'
}

/**
 * The ONE main action of a work order (AUT-4032), from its status, its next step and the rights of the member. Null when
 * there is nothing to do here: a cancelled order, or a step that is somebody else's.
 */
export function workshopOrderMainAction(input: WorkshopMainActionInput): WorkshopMainActionKind | null {
  const { status, rights } = input
  if (status === 'SCHEDULED') return rights.accept ? 'accept' : null
  if (status === 'INTAKE' || status === 'IN_PROGRESS') return inWorkshop(input)
  if (status === 'COMPLETED') return rights.billing ? 'checkout' : null
  return status === 'INVOICED' ? invoiced(input) : null
}

/** Steps whose main action already says it. */
const SELF_EXPLAINING: ReadonlyArray<NextStep['kind']> = ['CHECK_IN_OPEN', 'READY_FOR_BILLING', 'NO_TASKS', 'WAITING_TO_START', 'WAITING_FOR_ARRIVAL']

/** `step`: the text of the next step; the others are texts of their own. */
export type WorkshopOrderReason = 'step' | 'cancelled' | 'invoiced' | 'billingElsewhere'

/** What stands beside the main action. Without a main action there is always a reason. */
export function workshopOrderReason({
  status,
  step,
  main,
}: Pick<WorkshopMainActionInput, 'status' | 'step'> & { main: WorkshopMainActionKind | null }): WorkshopOrderReason | null {
  if (main) return step && !SELF_EXPLAINING.includes(step.kind) ? 'step' : null
  if (status === 'CANCELLED') return 'cancelled'
  if (status === 'INVOICED') return 'invoiced'
  return !step || step.kind === 'READY_FOR_BILLING' ? 'billingElsewhere' : 'step'
}
