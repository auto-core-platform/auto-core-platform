import { Ban, Link2, PackageCheck, PackageOpen, Replace, SearchX, Undo2 } from 'lucide-react'

import { canManageWorkshopTasks, canPickWorkshopParts } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export function workshopPartRequestAssignActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartRequestAssign}.${sanitizeActionIdSegment(lineItemId)}`
}

type WorkshopPartRequestPaletteState = { label: string; entries: readonly { lineItemId: string; label: string }[] }

type WorkshopPartRequestRunContext = {
  open: (actionId: string) => void
  cancel: (lineItemId: string) => void
  issue?: (lineItemId: string) => void
  exclude?: (lineItemId: string) => void
}

export function workshopPartRequestCancelActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartRequestCancel}.${sanitizeActionIdSegment(lineItemId)}`
}

/** "Artikel zuordnen": pick one open request, then the page opens its catalog search dialog. */
export function createWorkshopPartRequestAssignAction(
  state: WorkshopPartRequestPaletteState,
): EntityActionDefinition<Record<string, never>, WorkshopPartRequestRunContext> {
  return {
    id: ENTITY_ACTION_IDS.workshopPartRequestAssign,
    kind: 'run',
    label: state.label,
    icon: Link2,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPartRequestAssignActionId(entry.lineItemId),
      label: entry.label,
      icon: Link2,
      run: (_record, context) => context.open(workshopPartRequestAssignActionId(entry.lineItemId)),
    })),
    run: () => {},
  }
}

/** "Anforderung stornieren": pick one open request and withdraw it (AUT-2506). */
export function createWorkshopPartRequestCancelAction(
  state: WorkshopPartRequestPaletteState,
): EntityActionDefinition<Record<string, never>, WorkshopPartRequestRunContext> {
  return {
    id: ENTITY_ACTION_IDS.workshopPartRequestCancel,
    kind: 'run',
    label: state.label,
    icon: Undo2,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPartRequestCancelActionId(entry.lineItemId),
      label: entry.label,
      icon: Undo2,
      run: (_record, context) => context.cancel(entry.lineItemId),
    })),
    run: () => {},
  }
}

export function workshopPartRequestExcludeActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartRequestExclude}.${sanitizeActionIdSegment(lineItemId)}`
}

/** "Ausnehmen": take one free-text part of the service advisor out of picking (AUT-4089). */
export function createWorkshopPartRequestExcludeAction(
  state: WorkshopPartRequestPaletteState,
): EntityActionDefinition<Record<string, never>, WorkshopPartRequestRunContext> {
  return {
    id: ENTITY_ACTION_IDS.workshopPartRequestExclude,
    kind: 'run',
    label: state.label,
    icon: Ban,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPartRequestExcludeActionId(entry.lineItemId),
      label: entry.label,
      icon: Ban,
      run: (_record, context) => context.exclude?.(entry.lineItemId),
    })),
    run: () => {},
  }
}

export function workshopPartLineIssueActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartLineIssue}.${sanitizeActionIdSegment(lineItemId)}`
}

/** "Entnehmen": pick one staged part of the order and book it out (AUT-2404). */
export function createWorkshopPartLineIssueAction(
  state: WorkshopPartRequestPaletteState,
): EntityActionDefinition<Record<string, never>, WorkshopPartRequestRunContext> {
  return {
    id: ENTITY_ACTION_IDS.workshopPartLineIssue,
    kind: 'run',
    label: state.label,
    icon: PackageCheck,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPartLineIssueActionId(entry.lineItemId),
      label: entry.label,
      icon: PackageCheck,
      run: (_record, context) => context.issue?.(entry.lineItemId),
    })),
    run: () => {},
  }
}

export function workshopPartLineTakeFromStockActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartLineTakeFromStock}.${sanitizeActionIdSegment(lineItemId)}`
}

/** "Aus Lager nehmen": pick one ordered part of the order and release it from its purchase order (AUT-2762). */
export function createWorkshopPartLineTakeFromStockAction(
  state: WorkshopPartRequestPaletteState,
): EntityActionDefinition<Record<string, never>, { takeFromStock: (lineItemId: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.workshopPartLineTakeFromStock,
    kind: 'run',
    label: state.label,
    icon: PackageOpen,
    isAllowed: canPickWorkshopParts,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPartLineTakeFromStockActionId(entry.lineItemId),
      label: entry.label,
      icon: PackageOpen,
      run: (_record, context) => context.takeFromStock(entry.lineItemId),
    })),
    run: () => {},
  }
}

export function workshopPartLineNotFoundActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartLineNotFound}.${sanitizeActionIdSegment(lineItemId)}`
}

/** "Nicht gefunden": pick the part that is missing from its bin (AUT-4108). */
export function createWorkshopPartLineNotFoundAction(
  state: WorkshopPartRequestPaletteState,
): EntityActionDefinition<Record<string, never>, { reportNotFound: (lineItemId: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.workshopPartLineNotFound,
    kind: 'run',
    label: state.label,
    icon: SearchX,
    isAllowed: canPickWorkshopParts,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPartLineNotFoundActionId(entry.lineItemId),
      label: entry.label,
      icon: SearchX,
      run: (_record, context) => context.reportNotFound(entry.lineItemId),
    })),
    run: () => {},
  }
}

export function workshopPartLineReturnStagedActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartLineReturnStaged}.${sanitizeActionIdSegment(lineItemId)}`
}

/** "Zurück ins Lager": return staged parts of an order line back to a storage bin (AUT-3125). */
export function createWorkshopPartLineReturnStagedAction(
  state: WorkshopPartRequestPaletteState,
): EntityActionDefinition<Record<string, never>, { returnStaged?: (lineItemId: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.workshopPartLineReturnStaged,
    kind: 'run',
    label: state.label,
    icon: Undo2,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPartLineReturnStagedActionId(entry.lineItemId),
      label: entry.label,
      icon: Undo2,
      run: (_record, context) => context.returnStaged?.(entry.lineItemId),
    })),
    run: () => {},
  }
}

export function workshopPartLineUndoIssueActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartLineUndoIssue}.${sanitizeActionIdSegment(lineItemId)}`
}

/** "Entnahme zurücknehmen": undo the latest issue of a consumed part line back into the tote (AUT-3125). */
export function createWorkshopPartLineUndoIssueAction(
  state: WorkshopPartRequestPaletteState,
): EntityActionDefinition<Record<string, never>, { undoIssue?: (lineItemId: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.workshopPartLineUndoIssue,
    kind: 'run',
    label: state.label,
    icon: Undo2,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPartLineUndoIssueActionId(entry.lineItemId),
      label: entry.label,
      icon: Undo2,
      run: (_record, context) => context.undoIssue?.(entry.lineItemId),
    })),
    run: () => {},
  }
}

export function workshopPartLineReplaceSuccessorActionId(lineItemId: string): string {
  return `${ENTITY_ACTION_IDS.workshopPartLineReplaceSuccessor}.${sanitizeActionIdSegment(lineItemId)}`
}

/** "Durch Nachfolger ersetzen": swap a superseded part of the order for the current one (AUT-4058). */
export function createWorkshopPartLineReplaceSuccessorAction(
  state: WorkshopPartRequestPaletteState,
): EntityActionDefinition<Record<string, never>, { replaceWithSuccessor?: (lineItemId: string) => void }> {
  return {
    id: ENTITY_ACTION_IDS.workshopPartLineReplaceSuccessor,
    kind: 'run',
    label: state.label,
    icon: Replace,
    isAllowed: canManageWorkshopTasks,
    isEnabled: () => state.entries.length > 0,
    children: state.entries.map((entry) => ({
      id: workshopPartLineReplaceSuccessorActionId(entry.lineItemId),
      label: entry.label,
      icon: Replace,
      run: (_record, context) => context.replaceWithSuccessor?.(entry.lineItemId),
    })),
    run: () => {},
  }
}
