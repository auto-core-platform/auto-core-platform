import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Calculator, CheckCircle2, Download, Lock, Printer, Receipt, RotateCcw, Send, Trash2, Undo2, Upload, XCircle } from 'lucide-react'

import type { CostBearer, WarrantyClaim, WarrantyClaimStatus } from '@/api/types'
import { payerOptions } from '@/features/workshop/warranty-claims/claim-billing'
import { formatDate } from '@/lib/format'
import {
  availableStatusChanges,
  isWarrantyClaimContentEditable,
  warrantyClaimTypeLabel,
} from '@/features/workshop/warranty-claims/warranty-claim-form'
import { canManageWorkshopTasks, canOpenBackOfficeDetail } from './action-role-predicates'
import {
  ENTITY_ACTION_IDS,
  type EntityActionChild,
  type EntityActionDefinition,
} from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { workOrderWarrantyClaimsPath } from './work-order-detail-actions'
import { sanitizeActionIdSegment } from './work-order-row-actions'

export type WarrantyClaimActionClaim = Pick<WarrantyClaim, 'id' | 'type' | 'status' | 'updatedAt'>

/** The claims of one work order. The editor passes only its open claim, the palette all claims of the order. */
export type WarrantyClaimsActionRecord = {
  /** The work order id. */
  id: string
  claims: WarrantyClaimActionClaim[]
}

/** Handlers of the open claim editor. Without them (palette) an action opens the warranty tab with `?action=<id>`. */
export type WarrantyClaimPageHandlers = {
  print?: () => void
  submit?: () => void
  approve?: () => void
  reject?: () => void
  /** Opens the close confirmation of the editor. */
  close?: () => void
  /** Opens the delete confirmation of a draft. */
  delete?: () => void
  /** AUT-4234: opens the "file again" dialog of a rejected claim. */
  refile?: () => void
  /** AUT-4234: opens the confirmation that takes the decision back. */
  revertDecision?: () => void
  /** Sets the claimed amount to the net total of the selected lines (autosaved like a typed amount). */
  useLinesTotal?: () => void
  /** AUT-4204: set who pays the claimed tasks after the decision. */
  payCustomer?: () => void
  payWarranty?: () => void
  payGoodwill?: () => void
  payInternal?: () => void
  /** AUT-4583: the claim as a file for the manufacturer's portal, and the manufacturer's answer file. */
  transferFile?: () => void
  importAnswer?: () => void
}

export type WarrantyClaimActionContext = {
  navigate: NavigateFunction
  page?: WarrantyClaimPageHandlers
}

export type WarrantyClaimActionDefinition = EntityActionDefinition<
  WarrantyClaimsActionRecord,
  WarrantyClaimActionContext
>

/** The query param the warranty tab selects its claim by. */
export const WARRANTY_CLAIM_SEARCH_PARAM = 'claim'

type PageHandlerKey = keyof WarrantyClaimPageHandlers

function claimChildren(
  t: TFunction<'workshop'>,
  parentId: string,
  handler: PageHandlerKey,
  record: WarrantyClaimsActionRecord,
  isAvailable: (claim: WarrantyClaimActionClaim) => boolean,
): EntityActionChild<WarrantyClaimsActionRecord, WarrantyClaimActionContext>[] {
  return record.claims.filter(isAvailable).map((claim) => {
    const id = `${parentId}.${sanitizeActionIdSegment(claim.id)}`
    return {
      id,
      label: t('registryActions.warrantyClaimOption', {
        type: warrantyClaimTypeLabel(claim.type),
        date: formatDate(claim.updatedAt),
      }),
      run: (row, context) => {
        const run = context.page?.[handler]
        if (run) {
          run()
          return
        }
        const search = new URLSearchParams({ [WARRANTY_CLAIM_SEARCH_PARAM]: claim.id }).toString()
        context.navigate(buildActionDialogHref(workOrderWarrantyClaimsPath(row.id), id, search))
      },
    }
  })
}

function canChangeTo(status: Exclude<WarrantyClaimStatus, 'DRAFT'>) {
  return (claim: WarrantyClaimActionClaim) => availableStatusChanges(claim.status).includes(status)
}

function claimAction(
  t: TFunction<'workshop'>,
  spec: Pick<WarrantyClaimActionDefinition, 'id' | 'kind' | 'label' | 'icon'> & {
    handler: PageHandlerKey
    isAvailable: (claim: WarrantyClaimActionClaim) => boolean
  },
): WarrantyClaimActionDefinition {
  return {
    id: spec.id,
    kind: spec.kind,
    label: spec.label,
    icon: spec.icon,
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: (record) => record.claims.some(spec.isAvailable),
    children: (record) => claimChildren(t, spec.id, spec.handler, record, spec.isAvailable),
    run: () => undefined,
  }
}

export const PAYER_ACTIONS = {
  CUSTOMER: { id: ENTITY_ACTION_IDS.warrantyClaimPayCustomer, handler: 'payCustomer', label: 'registryActions.warrantyPayCustomer' },
  WARRANTY: { id: ENTITY_ACTION_IDS.warrantyClaimPayWarranty, handler: 'payWarranty', label: 'registryActions.warrantyPayWarranty' },
  GOODWILL: { id: ENTITY_ACTION_IDS.warrantyClaimPayGoodwill, handler: 'payGoodwill', label: 'registryActions.warrantyPayGoodwill' },
  INTERNAL: { id: ENTITY_ACTION_IDS.warrantyClaimPayInternal, handler: 'payInternal', label: 'registryActions.warrantyPayInternal' },
} as const satisfies Record<CostBearer, { id: string; handler: PageHandlerKey; label: string }>

/** AUT-4204: one action per payer, offered while a claim is approved or rejected. */
function payerActions(t: TFunction<'workshop'>): WarrantyClaimActionDefinition[] {
  return (Object.keys(PAYER_ACTIONS) as CostBearer[]).map((payer) => ({
    ...claimAction(t, {
      id: PAYER_ACTIONS[payer].id,
      kind: 'run',
      label: t(PAYER_ACTIONS[payer].label),
      icon: Receipt,
      handler: PAYER_ACTIONS[payer].handler,
      isAvailable: (claim) =>
        (claim.status === 'APPROVED' || claim.status === 'REJECTED') &&
        payerOptions(claim.type, claim.status).includes(payer),
    }),
    isAllowed: canManageWorkshopTasks,
  }))
}

/** Record actions of a warranty claim (Garantie/Kulanz tab of the work order). */
export function createWarrantyClaimActions(t: TFunction<'workshop'>): WarrantyClaimActionDefinition[] {
  return [
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimPrint,
      kind: 'run',
      label: t('registryActions.warrantyPrint'),
      icon: Printer,
      handler: 'print',
      isAvailable: () => true,
    }),
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimSubmit,
      kind: 'run',
      label: t('registryActions.warrantySubmit'),
      icon: Send,
      handler: 'submit',
      isAvailable: canChangeTo('SUBMITTED_EXTERNALLY'),
    }),
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimApprove,
      kind: 'dialog',
      label: t('registryActions.warrantyApprove'),
      icon: CheckCircle2,
      handler: 'approve',
      isAvailable: canChangeTo('APPROVED'),
    }),
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimReject,
      kind: 'dialog',
      label: t('registryActions.warrantyReject'),
      icon: XCircle,
      handler: 'reject',
      isAvailable: canChangeTo('REJECTED'),
    }),
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimRefile,
      kind: 'dialog',
      label: t('registryActions.warrantyRefile'),
      icon: RotateCcw,
      handler: 'refile',
      isAvailable: (claim) => claim.status === 'REJECTED',
    }),
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimRevertDecision,
      kind: 'dialog',
      label: t('registryActions.warrantyRevertDecision'),
      icon: Undo2,
      handler: 'revertDecision',
      isAvailable: (claim) => claim.status === 'APPROVED' || claim.status === 'REJECTED',
    }),
    // Opens the close confirmation of the editor, from the page and from the palette.
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimClose,
      kind: 'dialog',
      label: t('registryActions.warrantyClose'),
      icon: Lock,
      handler: 'close',
      isAvailable: canChangeTo('CLOSED'),
    }),
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimDelete,
      kind: 'dialog',
      label: t('registryActions.warrantyDelete'),
      icon: Trash2,
      handler: 'delete',
      isAvailable: (claim) => claim.status === 'DRAFT',
    }),
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimUseLinesTotal,
      kind: 'run',
      label: t('registryActions.warrantyUseLinesTotal'),
      icon: Calculator,
      handler: 'useLinesTotal',
      isAvailable: (claim) => isWarrantyClaimContentEditable(claim.status),
    }),
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimTransferFile,
      kind: 'run',
      label: t('registryActions.warrantyTransferFile'),
      icon: Download,
      handler: 'transferFile',
      isAvailable: () => true,
    }),
    claimAction(t, {
      id: ENTITY_ACTION_IDS.warrantyClaimImportAnswer,
      kind: 'dialog',
      label: t('registryActions.warrantyImportAnswer'),
      icon: Upload,
      handler: 'importAnswer',
      isAvailable: () => true,
    }),
    ...payerActions(t),
  ]
}

/** The child id of an action for one claim, e.g. `warrantyClaim.print.<claim>`. */
export function warrantyClaimActionId(parentId: string, claimId: string): string {
  return `${parentId}.${sanitizeActionIdSegment(claimId)}`
}
