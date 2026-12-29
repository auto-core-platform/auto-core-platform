import { FileCheck2, ListPlus, Phone, X } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

/** One finding's proposed lines (`proposalId`), or all open findings of the order (`null`, from Cmd+K). */
export type MechanicFindingAdoptRecord = { proposalId: string | null; adoptable: boolean }

export type MechanicFindingAdoptContext = { adopt: (proposalId: string | null) => void | Promise<void> }

/** `workshopFinding.adoptLines`: copy the proposed lines of a mechanic finding into its task; the same definition drives the button and Cmd+K. */
export function createMechanicFindingAdoptAction(
  label: string,
): EntityActionDefinition<MechanicFindingAdoptRecord, MechanicFindingAdoptContext> {
  return {
    id: ENTITY_ACTION_IDS.workshopFindingAdoptLines,
    kind: 'run',
    label,
    icon: ListPlus,
    isAllowed: (access) => can(access, 'workshop.task.lines.edit'),
    isEnabled: (record) => record.adoptable,
    whenUnavailable: 'disable',
    run: (record, context) => context.adopt(record.proposalId),
  }
}

/** One open finding (`proposalId`); from Cmd+K with several open ones, `choices` become the sub-entries. */
export type MechanicFindingAnswerRecord = {
  proposalId: string
  blocked: boolean
  choices: Array<{ proposalId: string; label: string; blocked: boolean }>
}

export type MechanicFindingAnswerContext = {
  accept: (proposalId: string) => void | Promise<void>
  reject: (proposalId: string) => void
}

type AnswerDefinition = EntityActionDefinition<MechanicFindingAnswerRecord, MechanicFindingAnswerContext>

const answerChildren =
  (answer: keyof MechanicFindingAnswerContext, parentId: string, gated: boolean) =>
  (record: MechanicFindingAnswerRecord) =>
    record.choices
      .filter((choice) => !gated || !choice.blocked)
      .map((choice) => ({
        id: `${parentId}.${sanitizeActionIdSegment(choice.proposalId)}`,
        label: choice.label,
        run: (_record: MechanicFindingAnswerRecord, context: MechanicFindingAnswerContext) =>
          context[answer](choice.proposalId),
      }))

/**
 * `workshopFinding.accept` / `.reject`: the advisor's answer to an open finding, with the rights of agent supervision.
 * `withChoices` is the Cmd+K form for several open findings; the page buttons use the plain form.
 */
export function createMechanicFindingAnswerActions(
  labels: { accept: string; reject: string },
  withChoices = false,
): [accept: AnswerDefinition, reject: AnswerDefinition] {
  const accept: AnswerDefinition = {
    id: ENTITY_ACTION_IDS.workshopFindingAccept,
    kind: 'run',
    label: labels.accept,
    icon: FileCheck2,
    isAllowed: (access) => can(access, 'agent.proposal.approve'),
    isEnabled: (record) => !record.blocked,
    whenUnavailable: 'disable',
    run: (record, context) => context.accept(record.proposalId),
    ...(withChoices ? { children: answerChildren('accept', ENTITY_ACTION_IDS.workshopFindingAccept, true) } : {}),
  }
  const reject: AnswerDefinition = {
    id: ENTITY_ACTION_IDS.workshopFindingReject,
    kind: 'run',
    label: labels.reject,
    icon: X,
    isAllowed: (access) => can(access, 'agent.proposal.reject'),
    isEnabled: () => true,
    run: (record, context) => context.reject(record.proposalId),
    ...(withChoices ? { children: answerChildren('reject', ENTITY_ACTION_IDS.workshopFindingReject, false) } : {}),
  }
  return [accept, reject]
}

/** `workshopFinding.phoneAnswer`: record what the customer answered on the phone (AUT-4737). */
export function createMechanicFindingPhoneAction(label: string, withChoices = false): AnswerPhoneDefinition {
  const id = ENTITY_ACTION_IDS.workshopFindingPhone
  return {
    id,
    kind: 'run',
    label,
    icon: Phone,
    isAllowed: (access) => can(access, 'workshop.estimate.decide') && can(access, 'agent.proposal.approve'),
    isEnabled: (record) => !record.blocked,
    whenUnavailable: 'disable',
    run: (record, context) => context.phone(record.proposalId),
    ...(withChoices
      ? {
          children: (record: MechanicFindingAnswerRecord) =>
            record.choices
              .filter((choice) => !choice.blocked)
              .map((choice) => ({
                id: `${id}.${sanitizeActionIdSegment(choice.proposalId)}`,
                label: choice.label,
                run: (_record: MechanicFindingAnswerRecord, context: MechanicFindingPhoneContext) =>
                  context.phone(choice.proposalId),
              })),
        }
      : {}),
  }
}

export type MechanicFindingPhoneContext = { phone: (proposalId: string) => void }

type AnswerPhoneDefinition = EntityActionDefinition<MechanicFindingAnswerRecord, MechanicFindingPhoneContext>
