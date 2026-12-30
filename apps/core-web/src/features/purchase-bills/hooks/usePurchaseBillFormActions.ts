import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { childActionDefinition, resolveEntityActionChildren } from '@/features/actions/entity-action'
import { useActionAccess } from '@/features/actions/use-action-access'
import {
  createPurchaseBillFormActions,
  createPurchaseBillRemoveLineAction,
} from '@/features/actions/page-control-actions'
import { createPurchaseInvoicePostActions } from '@/features/actions/purchase-invoice-post-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import type { PurchaseBillFormModel } from '../form-model'

const NO_DEFINITIONS: never[] = []

/** "Add line" and "Remove line" of the bill form as registry actions (page buttons and Cmd+K). */
export function usePurchaseBillLineActions(form: PurchaseBillFormModel, addStaged: () => void) {
  const { t } = useTranslation('finance')
  const access = useActionAccess()
  const addLine = useMemo(() => createPurchaseBillFormActions(t).addLine, [t])
  const removeLine = useMemo(() => createPurchaseBillRemoveLineAction(t), [t])
  const billId = form.initialData?.id ?? 'new'
  const hasStagedItem = Boolean(form.stagedItem)

  const addRecord = useMemo(() => ({ id: billId, enabled: hasStagedItem }), [billId, hasStagedItem])
  const lineRecord = useMemo(
    () => ({
      id: billId,
      lines: form.lines.map((line) => ({ key: line.tempId, label: line.description })),
    }),
    [billId, form.lines],
  )
  const run = useStableRun(addStaged)
  const removeByKey = useStableRun((key: string) => void form.removeLine(key))
  const addContext = useMemo(() => ({ run }), [run])
  const removeContext = useMemo(() => ({ removeLine: removeByKey }), [removeByKey])
  // Neither is offered in Cmd+K while the form is locked by a save conflict (AUT-3259).
  const locked = Boolean(form.conflict)
  const addDefinitions = useMemo(() => (locked ? NO_DEFINITIONS : [addLine]), [addLine, locked])
  const removeDefinitions = useMemo(() => (locked ? NO_DEFINITIONS : [removeLine]), [removeLine, locked])

  usePublishPageActions(addDefinitions, addRecord, addContext, access)
  usePublishPageActions(removeDefinitions, lineRecord, removeContext, access)

  // Resolved once: looking up its child in every row would build all children again for each of 300 lines (AUT-4880).
  const removeActions = useMemo(() => {
    const children = removeDefinitions.flatMap(
      (definition) => resolveEntityActionChildren(definition.children, lineRecord, removeContext) ?? [],
    )
    return new Map(children.map((child) => [child.id, childActionDefinition(removeLine, child)]))
  }, [removeDefinitions, removeLine, lineRecord, removeContext])

  return { access, addLine, addRecord, addContext, removeActions, lineRecord, removeContext }
}

/** "Take all" of the receipt picker as a registry action (page button and Cmd+K), while there are receipts. */
export function usePurchaseBillTakeAllAction(form: PurchaseBillFormModel) {
  const { t } = useTranslation('finance')
  const access = useActionAccess()
  const takeAll = useMemo(() => createPurchaseBillFormActions(t).takeAllDeliveries, [t])
  const billId = form.initialData?.id ?? 'new'
  const enabled = form.hasOpenDeliveries && !form.isDeliveredUntilInvalid
  const record = useMemo(() => ({ id: billId, enabled }), [billId, enabled])
  const run = useStableRun(form.takeAllDeliveries)
  const context = useMemo(() => ({ run }), [run])
  const offered = !form.conflict && form.receiptSummaries.length > 0
  const definitions = useMemo(() => (offered ? [takeAll] : NO_DEFINITIONS), [offered, takeAll])
  usePublishPageActions(definitions, record, context, access)
  return { access, takeAll, record, context }
}

/** "Create draft" of a new bill as a registry action (page button and Cmd+K). */
export function usePurchaseBillCreateDraftAction(form: PurchaseBillFormModel) {
  const { t } = useTranslation('finance')
  const access = useActionAccess()
  const { createDraft, createAndPost } = useMemo(() => createPurchaseBillFormActions(t), [t])
  const enabled = !form.isCreating && !form.documentBusy && !form.invalidDates.hasInvalid
  const record = useMemo(() => ({ id: 'new', enabled }), [enabled])
  const run = useStableRun(() => void form.handleCreateDraft())
  const context = useMemo(() => ({ run }), [run])
  const definitions = useMemo(() => (form.isEdit ? NO_DEFINITIONS : [createDraft]), [form.isEdit, createDraft])
  usePublishPageActions(definitions, record, context, access)
  const runAndPost = useStableRun(() => void form.handleCreateDraft('post'))
  const postContext = useMemo(() => ({ run: runAndPost }), [runAndPost])
  const postDefinitions = useMemo(() => (form.isEdit ? NO_DEFINITIONS : [createAndPost]), [form.isEdit, createAndPost])
  usePublishPageActions(postDefinitions, record, postContext, access)
  return { access, createDraft, record, context, createAndPost, postContext }
}

/** "Post" of an open draft as a registry action (page button and Cmd+K). */
export function usePurchaseBillPostAction(form: PurchaseBillFormModel, openPostDialog: () => void, canPost: boolean) {
  const { t } = useTranslation('finance')
  const access = useActionAccess()
  const postDraft = useMemo(() => createPurchaseInvoicePostActions(t).postDraft, [t])
  const { id = 'new', status = '' } = form.initialData ?? {}
  // A blocked post (no total, locked) reads as not DRAFT, so the Cmd+K entry is not offered instead of doing nothing.
  const effectiveStatus = canPost ? status : ''
  const record = useMemo(() => ({ id, status: effectiveStatus }), [id, effectiveStatus])
  const run = useStableRun(openPostDialog)
  const context = useMemo(() => ({ run }), [run])
  const definitions = useMemo(() => (form.isEdit ? [postDraft] : NO_DEFINITIONS), [form.isEdit, postDraft])
  usePublishPageActions(definitions, record, context, access)
  return { access, postDraft, record, context }
}
