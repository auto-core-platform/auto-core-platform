import type { ResolveWorkshopExtraWorkBody, WorkshopExtraWorkIssued } from '@/api/workshop-extra-work'

export type IssuedBearer = NonNullable<ResolveWorkshopExtraWorkBody['issued_lines_bearer']>

export interface IssuedChoice {
  bearer: IssuedBearer
  reason: string
}

/**
 * AUT-4400: what keeps "Limit to the approved amount" from being applied, as a key below `extraWork.issued`;
 * null when it can go ahead. Without the list (load failed) the server decides.
 */
export function issuedBlockerKey(
  issued: WorkshopExtraWorkIssued | undefined,
  loading: boolean,
  choice: IssuedChoice,
): 'loading' | 'undoFirst' | 'reasonMissing' | null {
  if (loading) return 'loading'
  if (!issued || issued.issued_lines.length === 0) return null
  if (!canMoveIssued(issued)) return 'undoFirst'
  return choice.reason.trim().length < 2 ? 'reasonMissing' : null
}

/** Every issued line is an extra part and the company invoices other cost bearers. */
export function canMoveIssued(issued: WorkshopExtraWorkIssued): boolean {
  return issued.split_invoicing_enabled && issued.issued_lines.every((line) => line.movable)
}

/** The request for limiting, with the cost bearer and reason once issued parts have to move. */
export function limitBody(issued: WorkshopExtraWorkIssued | undefined, choice: IssuedChoice): ResolveWorkshopExtraWorkBody {
  if (!issued || issued.issued_lines.length === 0) return { mode: 'LIMIT_TO_APPROVED' }
  return { mode: 'LIMIT_TO_APPROVED', issued_lines_bearer: choice.bearer, reason: choice.reason.trim() }
}

/** The order page with the task open and the line in view. */
export function issuedLinePath(orderId: string, taskId: string, lineId: string): string {
  return `/workshop/orders/${orderId}?${new URLSearchParams({ task: taskId, line: lineId }).toString()}`
}
