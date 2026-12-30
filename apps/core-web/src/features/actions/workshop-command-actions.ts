import type { TFunction } from 'i18next'
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  HelpCircle,
  Mic,
  Pencil,
  PenLine,
  Printer,
  RotateCcw,
  ScanLine,
} from 'lucide-react'

import {
  canApplyWorkshopCommand,
  canGenerateTyreReceipt,
  canReadTyreReceipt,
  canOpenTyrePrepareList,
  canOpenWorkshopOrder,
  canPrepareTyreSet,
  canScanTyreLabel,
  canUseWorkshopCommand,
} from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type WorkshopCommandActionRecord = {
  id?: string
  commandId?: string
}

export type WorkshopCommandActionContext = {
  apply?: () => void | Promise<void>
  applyNow?: () => void | Promise<void>
  review?: () => void | Promise<void>
  dictate?: () => void | Promise<void>
  edit?: () => void | Promise<void>
  reset?: () => void | Promise<void>
  choose?: (choiceId?: string) => void | Promise<void>
  openOrders?: () => void | Promise<void>
  exit?: () => void | Promise<void>
}

export function createWorkshopCommandActions<
  TRecord extends WorkshopCommandActionRecord = WorkshopCommandActionRecord,
>(
  t: TFunction<'workshop'>,
): EntityActionDefinition<TRecord, WorkshopCommandActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workshopCommandApply,
      kind: 'run',
      label: t('command.apply'),
      icon: Check,
      isAllowed: canApplyWorkshopCommand,
      isEnabled: () => true,
      run: (_record, context) => {
        void context.apply?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopCommandApplyNow,
      kind: 'run',
      label: t('command.applyNow'),
      icon: CheckCircle2,
      isAllowed: canApplyWorkshopCommand,
      isEnabled: () => true,
      run: (_record, context) => {
        void context.applyNow?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopCommandReview,
      kind: 'run',
      label: t('command.review'),
      icon: Clock,
      isAllowed: canUseWorkshopCommand,
      isEnabled: () => true,
      run: (_record, context) => {
        void context.review?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopCommandDictate,
      kind: 'run',
      label: t('command.record'),
      icon: Mic,
      isAllowed: canUseWorkshopCommand,
      isEnabled: () => true,
      run: (_record, context) => {
        void context.dictate?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopCommandEdit,
      kind: 'run',
      label: t('command.editSentence'),
      icon: Pencil,
      isAllowed: canUseWorkshopCommand,
      isEnabled: () => true,
      run: (_record, context) => {
        void context.edit?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopCommandReset,
      kind: 'run',
      label: t('command.reset'),
      icon: RotateCcw,
      isAllowed: canUseWorkshopCommand,
      isEnabled: () => true,
      run: (_record, context) => {
        void context.reset?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopCommandChoose,
      kind: 'run',
      label: t('command.choose'),
      icon: HelpCircle,
      isAllowed: canUseWorkshopCommand,
      isEnabled: () => true,
      run: (_record, context) => {
        void context.choose?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopCommandOpenOrders,
      kind: 'navigate',
      label: t('command.openOrders'),
      icon: ExternalLink,
      isAllowed: canOpenWorkshopOrder,
      isEnabled: () => true,
      run: (_record, context) => {
        void context.openOrders?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopCommandExit,
      kind: 'run',
      label: t('command.backToSearch'),
      icon: ArrowLeft,
      isAllowed: canUseWorkshopCommand,
      isEnabled: () => true,
      run: (_record, context) => {
        void context.exit?.()
      },
    },
  ]
}

export type TyrePrepareActionRecord = {
  prepared: boolean
  /** A row of "Zurück ins Regal": only "Erledigt" applies. */
  returnDue?: boolean
}

export type TyrePrepareActionContext = {
  toggle?: () => void | Promise<void>
  print?: () => void
}

/** "Reifen vorbereiten" (Morgen vorbereiten): tick or untick the selected row. Same mutation and undo as the row button. */
export function createTyrePrepareActions(
  t: TFunction<'inventory'>,
): EntityActionDefinition<TyrePrepareActionRecord, TyrePrepareActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workshopTyrePrepareMark,
      kind: 'run',
      label: t('tyreStorage.prepare.cmdMark'),
      icon: Check,
      isAllowed: canPrepareTyreSet,
      isEnabled: (record) => !record.returnDue && !record.prepared,
      run: (_record, context) => {
        void context.toggle?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopTyrePrepareUnmark,
      kind: 'run',
      label: t('tyreStorage.prepare.cmdUnmark'),
      icon: RotateCcw,
      isAllowed: canPrepareTyreSet,
      isEnabled: (record) => !record.returnDue && record.prepared,
      run: (_record, context) => {
        void context.toggle?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopTyrePrepareReturned,
      kind: 'run',
      label: t('tyreStorage.prepare.cmdReturned'),
      icon: Check,
      isAllowed: canPrepareTyreSet,
      isEnabled: (record) => record.returnDue === true,
      run: (_record, context) => {
        void context.toggle?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopTyrePreparePrint,
      kind: 'run',
      label: t('tyreStorage.prepare.print'),
      icon: Printer,
      isAllowed: canOpenTyrePrepareList,
      isEnabled: () => true,
      run: (_record, context) => {
        context.print?.()
      },
    },
  ]
}

export type WorkshopScanLabelContext = {
  openScanner: () => void
}

/** Cmd+K and page button: opens the tyre label scanner sheet (only offered when `tyreQrScanEnabled`). */
export function createWorkshopScanLabelAction(
  t: TFunction<'inventory'>,
): EntityActionDefinition<object, WorkshopScanLabelContext> {
  return {
    id: ENTITY_ACTION_IDS.workshopScanTyreLabel,
    kind: 'dialog',
    label: t('tyreStorage.scan.action'),
    icon: ScanLine,
    isAllowed: canScanTyreLabel,
    isEnabled: () => true,
    run: (_record, context) => {
      context.openScanner()
    },
  }
}

export type TyreReceiptActionRecord = {
  id: string
  /** The CHECK_IN event the receipt belongs to; null when the set has none. */
  eventId: string | null
  /** The PDF exists: signing is closed. */
  frozen: boolean
  /** Generating right now, or the legal texts are missing: same as the disabled page buttons. */
  blocked?: boolean
}

export type TyreReceiptActionContext = {
  print: (eventId: string) => void | Promise<void>
  sign: (eventId: string) => void
}

/** Cmd+K on the set detail: the same flows as the receipt buttons (only registered while `tyreStorageReceiptEnabled`). */
export function createTyreReceiptActions(
  t: TFunction<'inventory'>,
): EntityActionDefinition<TyreReceiptActionRecord, TyreReceiptActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workshopTyreReceiptPrint,
      kind: 'run',
      label: t('tyreStorage.receipt.cmdPrint'),
      icon: Printer,
      isAllowed: canReadTyreReceipt,
      isEnabled: (record) => record.eventId !== null && !record.blocked,
      run: (record, context) => {
        if (record.eventId) void context.print(record.eventId)
      },
    },
    {
      id: ENTITY_ACTION_IDS.workshopTyreReceiptSign,
      kind: 'dialog',
      label: t('tyreStorage.receipt.cmdSign'),
      icon: PenLine,
      isAllowed: canGenerateTyreReceipt,
      isEnabled: (record) => record.eventId !== null && !record.frozen && !record.blocked,
      run: (record, context) => {
        if (record.eventId) context.sign(record.eventId)
      },
    },
  ]
}
