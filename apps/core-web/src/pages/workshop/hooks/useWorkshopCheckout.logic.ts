import type { IssueOverride } from './useWorkshopCheckout.helpers'
import { draftNotApprovedToast, estimateNotApprovedNumber } from '@/features/workshop/estimate-not-approved'
import { withoutCancelledLineItems } from '@/lib/cancelled-line-item'
import { extraWorkConflictOf, requestExtraWork, type ExtraWorkConflict } from '@/features/workshop/extra-work'
import { RecallBillingCancelled } from '@/features/workshop/recall-billing'
import { invoiceSettingsNotice, type InvoiceSettingsNotice } from '@/lib/invoice-settings-notice'
import { toast } from 'sonner'
import { parseDecimalInput } from '@/lib/decimal-input'
import { formatInvoiceNumber } from '@/lib/format'
import type { DiscountType, Invoice } from '@/api/types'
import { EMPTY_DISCOUNT_STATE, type DiscountState } from './useWorkshopCalculations'
import { findInvoiceItemForWorkshopLine } from '@/lib/workshop-checkout-billing'
import type { CheckoutFooterProps } from '../components/CheckoutFooter'
import { i18n } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { getMissingCustomerFields, type MissingCustomerField } from '@/lib/customer-identity-error'
import { takesDiscount } from '../components/shared-task-discount'

export interface InvoiceLineDiscountUpdate {
  id: string
  discountType: DiscountType | null
  discountValue: number | null
}

/**
 * The discount as the server takes it. Only an empty field or 0 means "no discount". Text that is no number keeps
 * its type without an amount, so the server refuses it with an error and a stored discount is never removed.
 */
export function toDiscountPayload({ type, value }: DiscountState): Omit<InvoiceLineDiscountUpdate, 'id'> {
  const amount = parseDecimalInput(value)
  const none = !type || !value.trim() || amount === 0
  return none ? { discountType: null, discountValue: null } : { discountType: type, discountValue: amount }
}

export function buildInvoiceLineDiscountUpdates(
  lineDiscountOverrides: Record<string, DiscountState>,
  checkoutLineRowByRowKey: Map<string, { lineItem: { id: string } }>,
  invoiceItems: Invoice['items'],
): InvoiceLineDiscountUpdate[] {
  const lineItemUpdatesById: Record<string, InvoiceLineDiscountUpdate> = {}

  for (const [rowKey, discount] of Object.entries(lineDiscountOverrides)) {
    const lineRow = checkoutLineRowByRowKey.get(rowKey)
    if (!lineRow) continue

    const invoiceItem = findInvoiceItemForWorkshopLine(
      invoiceItems,
      lineRow.lineItem.id,
    )
    if (!invoiceItem) continue

    lineItemUpdatesById[invoiceItem.id] = { id: invoiceItem.id, ...toDiscountPayload(discount) }
  }

  return Object.values(lineItemUpdatesById)
}

export function buildCheckoutFooterProps(
  props: CheckoutFooterProps,
): CheckoutFooterProps {
  return props
}

export interface OpenCheckoutTask {
  id: string
  title: string
}

/** Why "Rechnungsentwurf anlegen" is disabled; null when it is not blocked by the order state. */
export type DraftBlockReason = (
  | { kind: 'openTasks'; tasks: OpenCheckoutTask[] }
  | { kind: 'notCompleted' }
  | { kind: 'noLines' }
) & {
  /** Set when it blocks issuing an existing draft instead of creating one. */
  step?: 'issue'
}

type CheckoutTask = {
  id: string
  title: string
  status: string
  lineItems?: Array<{ partExecutionStatus?: string | null }>
}

export function getDraftBlockReason(params: {
  orderStatus?: string
  activeInvoiceId: string | null
  tasks: CheckoutTask[]
}): DraftBlockReason | null {
  if (params.activeInvoiceId) return null
  return orderNotCompletedReason(params.orderStatus, params.tasks) ?? noLinesReason(params.orderStatus, params.tasks)
}

/** AUT-4066: a finished order without a line cannot be invoiced; the server answers the same way. */
function noLinesReason(orderStatus: string | undefined, tasks: CheckoutTask[]): DraftBlockReason | null {
  if (orderStatus !== 'COMPLETED') return null
  const allEmpty = tasks.every((task) => task.lineItems && withoutCancelledLineItems(task.lineItems).length === 0)
  return allEmpty ? { kind: 'noLines' } : null
}

/** AUT-4051: a draft exists but the order was reopened, e.g. by a task added afterwards. */
export function getIssueBlockReason(params: {
  orderStatus?: string
  invoiceStatus: string | null
  tasks: Array<{ id: string; title: string; status: string }>
}): DraftBlockReason | null {
  if (params.invoiceStatus !== 'DRAFT') return null
  const reason = orderNotCompletedReason(params.orderStatus, params.tasks)
  return reason && { ...reason, step: 'issue' }
}

/** The one reason the checkout shows: creating is blocked without a draft, issuing with one. */
export function getCheckoutBlockReason(params: {
  orderStatus?: string
  activeInvoiceId: string | null
  invoiceStatus: string | null
  tasks: CheckoutTask[]
}): DraftBlockReason | null {
  return params.activeInvoiceId ? getIssueBlockReason(params) : getDraftBlockReason(params)
}

function orderNotCompletedReason(
  orderStatus: string | undefined,
  allTasks: Array<{ id: string; title: string; status: string }>,
): DraftBlockReason | null {
  if (!orderStatus || ['COMPLETED', 'INVOICED', 'CANCELLED'].includes(orderStatus)) return null
  const tasks = allTasks.filter((task) => task.status !== 'DONE').map(({ id, title }) => ({ id, title }))
  return tasks.length > 0 ? { kind: 'openTasks', tasks } : { kind: 'notCompleted' }
}

function primaryActionKey(openInvoice: boolean, rebill: boolean) {
  if (openInvoice) return 'checkout.openInvoice'
  return rebill ? 'checkout.rebill' : 'checkout.primaryAction'
}

export function getCheckoutCapabilities(params: {
  orderStatus?: string
  activeInvoiceId: string | null
  invoiceStatus: string | null
  isLocked: boolean
  isCreateDraftPending: boolean
  isIssuePending: boolean
  orderInvoices?: Array<{ status?: string }> | null
  /** AUT-4049: an invoice of this order was credited in full and no new one exists yet. */
  isCredited?: boolean
}) {
  const canCreateDraftInCheckout =
    !params.activeInvoiceId &&
    params.orderStatus === 'COMPLETED' &&
    !params.isCreateDraftPending
  const canIssueInvoiceInCheckout =
    !!params.activeInvoiceId &&
    params.invoiceStatus === 'DRAFT' &&
    !params.isLocked &&
    !params.isIssuePending
  const isInvoicedWithLinkedInvoice =
    params.orderStatus === 'INVOICED' && !!params.activeInvoiceId
  const primaryCheckoutActionLabel = i18n.t(
    primaryActionKey(isInvoicedWithLinkedInvoice, !!params.isCredited && !params.activeInvoiceId && params.orderStatus === 'COMPLETED'),
    { ns: 'workshop' },
  )

  return {
    canCreateDraftInCheckout,
    canIssueInvoiceInCheckout,
    isInvoicedWithLinkedInvoice,
    // A draft locks no task (AUT-4051); any other invoice of the order does, credited or not. Unknown status locks.
    hasIssuedInvoice:
      (!!params.activeInvoiceId && params.invoiceStatus !== 'DRAFT') ||
      !!params.orderInvoices?.some((invoice) => invoice.status !== 'DRAFT'),
    primaryCheckoutActionLabel,
  }
}

export function computeTaskLineDiscountOverrides(
  taskId: string,
  value: string,
  checkoutLineRows: Array<{ taskId: string; rowKey: string; lineItem?: { unitPrice: number } }>,
  currentOverrides: Record<string, DiscountState>,
): Record<string, DiscountState> {
  const taskLineKeys = checkoutLineRows
    .filter((lineRow) => lineRow.taskId === taskId && takesDiscount(lineRow))
    .map((lineRow) => lineRow.rowKey)

  const next = { ...currentOverrides }
  taskLineKeys.forEach((rowKey) => {
    next[rowKey] = value.trim()
      ? { type: 'PERCENTAGE', value }
      : { type: null, value: '' }
  })
  return next
}

export function computeUpdatedLineDiscountType(
  rowKey: string,
  value: string,
  currentOverrides: Record<string, DiscountState>,
  seed: Record<string, DiscountState>,
): Record<string, DiscountState> {
  const nextType = value === 'NONE' ? null : (value as DiscountType)
  const current =
    currentOverrides[rowKey] ?? seed[rowKey] ?? EMPTY_DISCOUNT_STATE
  return {
    ...currentOverrides,
    [rowKey]: {
      ...current,
      type: nextType,
      value: nextType ? current.value : '',
    },
  }
}

export function computeUpdatedLineDiscountValue(
  rowKey: string,
  value: string,
  currentOverrides: Record<string, DiscountState>,
  seed: Record<string, DiscountState>,
): Record<string, DiscountState> {
  const current =
    currentOverrides[rowKey] ?? seed[rowKey] ?? EMPTY_DISCOUNT_STATE
  return {
    ...currentOverrides,
    [rowKey]: {
      ...current,
      value,
    },
  }
}

/** A refusal that a question handles, or that the user already answered with no: no error toast. */
function answeredElsewhere(
  orderId: string,
  error: unknown,
  estimateGate: Parameters<typeof executeCreateDraftInvoice>[2],
): boolean {
  if (error instanceof RecallBillingCancelled) return true
  if (!estimateGate) return false
  const extraWork = extraWorkConflictOf(error)
  if (extraWork) {
    void requestExtraWork({ orderId, conflict: extraWork, resume: () => estimateGate.retry?.() })
    return true
  }
  const estimateNumber = estimateNotApprovedNumber(error)
  if (estimateNumber === null) return false
  estimateGate.onNotApproved(estimateNumber)
  return true
}

export async function executeCreateDraftInvoice(
  orderId: string,
  createDraftInvoice: {
    mutateAsync: (
      input: string | { orderId: string; estimateOverrideReason?: string },
    ) => Promise<Invoice & { invoices?: unknown[] }>
  },
  estimateGate?: {
    reason?: string
    /** Called instead of the error toast while the estimate was not approved (AUT-2023). */
    onNotApproved: (estimateNumber: string) => void
    /** Creates the draft again once declined or unconfirmed extra work is settled (AUT-3871). */
    retry?: () => void
  },
): Promise<string | null> {
  try {
    const invoice = await createDraftInvoice.mutateAsync(
      estimateGate?.reason ? { orderId, estimateOverrideReason: estimateGate.reason } : orderId,
    )
    toast.success(
      i18n.t('checkout.toast.draftInvoiceCreated', {
        ns: 'workshop',
        number: formatInvoiceNumber(invoice),
      }),
    )
    const created = invoice.invoices?.length ?? 1
    if (created > 1) {
      toast.info(i18n.t('orderDetail.toast.invoicesCreated', { ns: 'workshop', count: created }))
    }
    return invoice.id
  } catch (error: unknown) {
    if (answeredElsewhere(orderId, error, estimateGate)) return null
    toast.error(
      getErrorMessage(error, i18n.t('checkout.toast.draftInvoiceFailed', { ns: 'workshop' })),
    )
    return null
  }
}

type UpdateInvoiceDiscountMutation = {
  mutateAsync: (args: {
    invoiceId: string
    payload: { lineItems: InvoiceLineDiscountUpdate[] }
  }) => Promise<unknown>
}

/** Persists pending checkout line-discount edits onto the draft (no-op without edits). */
async function saveLineDiscountOverrides(params: {
  activeInvoiceId: string
  fetchedInvoice: Invoice | null | undefined
  lineDiscountOverrides: Record<string, DiscountState>
  checkoutLineRowByRowKey: Map<string, { lineItem: { id: string } }>
  updateInvoiceDiscount: UpdateInvoiceDiscountMutation
}): Promise<void> {
  const { fetchedInvoice, lineDiscountOverrides } = params
  if (!fetchedInvoice || Object.keys(lineDiscountOverrides).length === 0) return
  const lineItems = buildInvoiceLineDiscountUpdates(
    lineDiscountOverrides,
    params.checkoutLineRowByRowKey,
    fetchedInvoice.items,
  )
  if (lineItems.length === 0) return
  await params.updateInvoiceDiscount.mutateAsync({
    invoiceId: params.activeInvoiceId,
    payload: { lineItems },
  })
}

/**
 * AUT-2423: the issue dialog shows the invoice's totals, so pending discount edits are saved
 * (the mutation refreshes the cached invoice) before the dialog opens. False = save failed.
 */
export async function saveDiscountsBeforeIssueDialog(
  params: Parameters<typeof saveLineDiscountOverrides>[0],
): Promise<boolean> {
  try {
    await saveLineDiscountOverrides(params)
    return true
  } catch (error: unknown) {
    toast.error(
      getErrorMessage(error, i18n.t('checkout.toast.invoiceIssueFailed', { ns: 'workshop' })),
    )
    return false
  }
}

export async function executeIssueInvoiceWithDiscounts(params: {
  activeInvoiceId: string
  fetchedInvoice: Invoice | null | undefined
  lineDiscountOverrides: Record<string, DiscountState>
  checkoutLineRowByRowKey: Map<string, { lineItem: { id: string } }>
  updateInvoiceDiscount: {
    mutateAsync: (args: {
      invoiceId: string
      payload: { lineItems: InvoiceLineDiscountUpdate[] }
    }) => Promise<unknown>
  }
  issueInvoice: {
    mutateAsync: (
      input:
        | string
        | ({ invoiceId: string } & IssueOverride),
    ) => Promise<Invoice>
  }
  override?: IssueOverride
  /** Receives the missing customer fields of a 422 customer-incomplete answer, instead of the generic toast. */
  onCustomerIncomplete?: (fields: MissingCustomerField[]) => void
  /** Receives a refusal that is fixed in the settings; the dialog shows it with the way there. */
  onSettingsNotice?: (notice: InvoiceSettingsNotice) => void
  /** Called instead of the error toast while extra work is declined or unconfirmed (AUT-3871). */
  onExtraWork?: (conflict: ExtraWorkConflict) => void
}): Promise<boolean> {
  const {
    activeInvoiceId,
    fetchedInvoice,
    lineDiscountOverrides,
    checkoutLineRowByRowKey,
    updateInvoiceDiscount,
    issueInvoice,
    override,
    onCustomerIncomplete,
    onSettingsNotice,
    onExtraWork,
  } = params

  try {
    await saveLineDiscountOverrides({
      activeInvoiceId,
      fetchedInvoice,
      lineDiscountOverrides,
      checkoutLineRowByRowKey,
      updateInvoiceDiscount,
    })

    const invoice = await issueInvoice.mutateAsync(
      override ? { invoiceId: activeInvoiceId, ...override } : activeInvoiceId,
    )
    toast.success(
      i18n.t('checkout.toast.invoiceIssued', {
        ns: 'workshop',
        number: formatInvoiceNumber(invoice),
      }),
    )
    return true
  } catch (error: unknown) {
    const missing = getMissingCustomerFields(error)
    if (missing.length > 0 && onCustomerIncomplete) {
      onCustomerIncomplete(missing)
      return false
    }
    const extraWork = extraWorkConflictOf(error)
    if (extraWork && onExtraWork) {
      onExtraWork(extraWork)
      return false
    }
    const settingsNotice = invoiceSettingsNotice(error)
    if (settingsNotice && onSettingsNotice) {
      onSettingsNotice(settingsNotice)
      return false
    }
    toast.error(
      getErrorMessage(error, i18n.t('checkout.toast.invoiceIssueFailed', { ns: 'workshop' })),
      draftNotApprovedToast(error),
    )
    return false
  }
}

/** AUT-4049: an invoice of the order was credited in full. */
export function hasCreditedInvoice(order: { invoices?: Array<{ fully_credited_at?: unknown }> } | undefined): boolean {
  return !!order?.invoices?.some((invoice) => !!invoice.fully_credited_at)
}
