import { stripLeadingNoBrand } from '@/lib/part-line-text'
import { formatCheckoutAmount } from './checkout-vat'
import { Fragment, type ReactNode } from 'react'
import { useFocusIssueAfterDraft } from './use-focus-issue-after-draft'
import { InfoHint } from '@/components/ui/info-hint'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { useTranslation } from 'react-i18next'
import { CostBearerTotals } from './CostBearerTotals'
import { CheckoutInvoiceDiscount } from './CheckoutInvoiceDiscount'
import type { UpcomingDiscount } from './DiscountTakeoverLine'
import type { UpdateInvoiceDiscountPayload } from '@/api/invoices'
import { CheckoutDiscountInput } from './CheckoutDiscountInput'
import { UnpricedLinesNote } from './UnpricedLinesNote'
import { unpricedCheckoutLines } from './unpriced-lines'
import type { CostBearerView } from './cost-bearer-view'
import type { TFunction } from 'i18next'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn, formatCurrency } from '@/lib/utils'
import { formatInvoiceNumber } from '@/lib/format'
import { isDraftStale } from './draft-stale'
import { CheckoutShopSuppliesRow } from './CheckoutShopSupplies'
import type { CheckoutBilling } from './checkout-billing'
import { sharedTaskPercent, takesDiscount } from './shared-task-discount'
import type { Invoice, WorkshopInvoiceSummary } from '@/api/types'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { sanitizeActionIdSegment } from '@/features/actions/work-order-row-actions'
import { checkoutRounding, checkoutVatBuckets } from './checkout-vat'
import type { GroupedCheckoutTask } from '../hooks/useWorkshopCalculations'
import {
  WorkOrderDetailActionButton,
  type WorkOrderDetailActionBinding,
} from './WorkOrderDetailActionButton'

// Phone layout stacks the table cells, so headers move into a data-label prefix.
const mobileLabel =
  'max-md:before:mr-1.5 max-md:before:text-xs max-md:before:font-normal max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]'

export interface CheckoutSummaryProps {
  activeInvoiceId: string | null | undefined
  fetchedInvoice: Invoice | null | undefined
  isInvoiceLoading: boolean
  isLocked: boolean
  canCreateDraftInCheckout: boolean
  canIssueInvoiceInCheckout: boolean
  invoiceWarning?: ReactNode
  createDraftPending: boolean
  issuePending: boolean
  groupedCheckoutTasks: GroupedCheckoutTask[]
  expandedTaskGroups: Record<string, boolean>
  taskDiscountOverrides: Record<string, string>
  totals: CheckoutBilling
  onToggleGroup: (taskId: string) => void
  onTaskDiscountValueChange: (taskId: string, value: string) => void
  onLineDiscountTypeChange: (rowKey: string, value: string) => void
  onLineDiscountValueChange: (rowKey: string, value: string) => void
  onCreateDraftInvoice: () => void
  onIssueInvoice: () => void
  onReopenTask: (taskId: string) => void
  /** A task state (AUT-4051) also shows its reason under the button; `true` is the customer block. */
  issueBlocked?: boolean | 'openTasks' | 'notCompleted' | 'noLines' | 'payerReferences' | 'invalidDiscount'
  /** AUT-4047: set when others than the customer pay a part of the order. */
  costBearers?: CostBearerView | null
  orderInvoices?: WorkshopInvoiceSummary[]
  /** AUT-4064: stores the invoice discount or final price on the draft. */
  onSaveInvoiceDiscount?: (payload: UpdateInvoiceDiscountPayload) => Promise<boolean>
  /** True while the total discount or final price shows a refused entry: it blocks the invoice buttons. */
  onInvoiceDiscountInvalid?: (invalid: boolean) => void
  /** AUT-4829: what the next draft takes over from the credited invoice. */
  upcomingDiscount?: UpcomingDiscount | null
}

/** The page passes the registry binding next to the props the checkout hook builds. */
export type CheckoutActionBindingProps = {
  actionBinding: WorkOrderDetailActionBinding
}

type CheckoutInvoiceActionsProps = Pick<
  CheckoutSummaryProps,
  | 'activeInvoiceId'
  | 'fetchedInvoice'
  | 'canCreateDraftInCheckout'
  | 'canIssueInvoiceInCheckout'
  | 'createDraftPending'
  | 'issuePending'
  | 'onCreateDraftInvoice'
  | 'onIssueInvoice'
  | 'issueBlocked'
> &
  CheckoutActionBindingProps

/** Draft and issue invoice: registry actions, the same entries Cmd+K offers for the order. */
function CheckoutInvoiceProgress({ creatingDraft, issuing }: { creatingDraft: boolean; issuing: boolean }) {
  const { t } = useTranslation('workshop')
  return (
    <span role='status' className='sr-only'>
      {creatingDraft && t('checkoutSummary.creatingDraft')}
      {issuing && t('checkoutSummary.issuing')}
    </span>
  )
}

/** AUT-2422: regenerate or discard a draft whose order changed; the same registry actions Cmd+K offers. */
function DraftMaintenanceButtons({
  actionBinding,
  activeInvoiceId,
  fetchedInvoice,
  canChange,
}: CheckoutActionBindingProps &
  Pick<CheckoutSummaryProps, 'activeInvoiceId' | 'fetchedInvoice'> & { canChange: boolean }) {
  const { draft } = actionBinding
  if (!draft || !activeInvoiceId || fetchedInvoice?.status !== 'DRAFT') return null
  return (
    <>
      <WorkOrderDetailActionButton
        binding={actionBinding}
        actionId={ENTITY_ACTION_IDS.workOrderPreviewDraftInvoice}
        page={draft.page}
        whenUnavailable='disable'
        variant='outline'
        size='sm'
        showIcon={false}
        className='max-md:min-h-11'
        loading={draft.previewPending}
        aria-busy={draft.previewPending}
      />
      {[ENTITY_ACTION_IDS.workOrderRegenerateDraftInvoice, ENTITY_ACTION_IDS.workOrderDiscardDraftInvoice].map(
        (actionId) => (
          <WorkOrderDetailActionButton
            key={actionId}
            binding={actionBinding}
            actionId={actionId}
            page={draft.page}
            whenUnavailable='disable'
            variant='outline'
            size='sm'
            showIcon={false}
            className='max-md:min-h-11'
            disabled={!canChange || draft.pending}
          />
        ),
      )}
    </>
  )
}

type PrimaryButtonProps = {
  activeInvoiceId: CheckoutInvoiceActionsProps['activeInvoiceId']
  fetchedInvoice: CheckoutInvoiceActionsProps['fetchedInvoice']
  binding: CheckoutInvoiceActionsProps['actionBinding']
  page: { createDraftInvoice: () => void; issueInvoice: () => void }
  createDisabled: boolean
  issueDisabled: boolean
  createPending: boolean
  issuePending: boolean
  issueBlocked: CheckoutSummaryProps['issueBlocked']
}

const ISSUE_REASON_ID = 'checkout-issue-disabled-reason'

/** The line under a disabled "Rechnung ausstellen" (AUT-4051) or "Entwurf anlegen" (AUT-4066). */
function useIssueBlockText(kind: CheckoutSummaryProps['issueBlocked']): string | null {
  const { t } = useTranslation('workshop')
  if (typeof kind !== 'string') return null
  if (kind === 'invalidDiscount') return t('checkoutSummary.disabledInvalidDiscount')
  if (kind === 'noLines') return t('checkoutSummary.draftDisabledNoLines')
  if (kind === 'payerReferences') return t('payerApproval.issueDisabled')
  return kind === 'openTasks'
    ? t('checkoutSummary.issueDisabledOpenTasks')
    : t('checkoutSummary.issueDisabledNotCompleted')
}

/** The reasons that also hold back creating the draft, not only issuing it. */
function blocksDraft(kind: CheckoutSummaryProps['issueBlocked']): boolean {
  return kind === 'noLines' || kind === 'invalidDiscount'
}

/** "Rechnungsentwurf anlegen" until an invoice exists, then "Rechnung ausstellen" for a draft. */
function CheckoutPrimaryInvoiceButton({
  activeInvoiceId,
  fetchedInvoice,
  binding,
  page,
  createDisabled,
  issueDisabled,
  createPending,
  issuePending,
  issueBlocked,
}: PrimaryButtonProps) {
  const creating = !activeInvoiceId
  const reason = useIssueBlockText(creating && !blocksDraft(issueBlocked) ? false : issueBlocked)
  if (!creating && fetchedInvoice?.status !== 'DRAFT') return null
  const pending = creating ? createPending : issuePending
  return (
    <div className='flex flex-col items-end gap-1'>
      <WorkOrderDetailActionButton
        binding={binding}
        actionId={creating ? ENTITY_ACTION_IDS.workOrderCreateDraftInvoice : ENTITY_ACTION_IDS.workOrderIssueInvoice}
        page={page}
        whenUnavailable='disable'
        variant='default'
        size='lg'
        showIcon={false}
        className='max-md:min-h-11 max-md:px-4'
        disabled={creating ? createDisabled : issueDisabled}
        aria-describedby={disabledReasonDescribedBy(ISSUE_REASON_ID, reason)}
        aria-busy={pending}
        loading={pending}
      />
      <DisabledReason id={ISSUE_REASON_ID} reason={reason} />
    </div>
  )
}

/** The invoice is still to be created or issued, so the main action of the open billing is that step. */
export function hasOpenInvoiceStep({ activeInvoiceId, fetchedInvoice }: Pick<CheckoutSummaryProps, 'activeInvoiceId' | 'fetchedInvoice'>): boolean {
  return !activeInvoiceId || fetchedInvoice?.status === 'DRAFT'
}

/** The main action of the page while the billing is open: create the draft, then issue it. */
export function CheckoutInvoiceMainAction({
  activeInvoiceId,
  fetchedInvoice,
  canCreateDraftInCheckout,
  canIssueInvoiceInCheckout,
  createDraftPending,
  issuePending,
  onCreateDraftInvoice,
  onIssueInvoice,
  actionBinding,
  issueBlocked = false,
}: CheckoutInvoiceActionsProps) {
  const page = { createDraftInvoice: onCreateDraftInvoice, issueInvoice: onIssueInvoice }
  const containerRef = useFocusIssueAfterDraft({
    issueVisible: Boolean(activeInvoiceId) && fetchedInvoice?.status === 'DRAFT',
    createDraftPending,
    retryKey: `${issuePending}${canIssueInvoiceInCheckout}`,
  })

  return (
    <div ref={containerRef}>
      <CheckoutInvoiceProgress creatingDraft={createDraftPending} issuing={issuePending} />
      <CheckoutPrimaryInvoiceButton
        activeInvoiceId={activeInvoiceId}
        fetchedInvoice={fetchedInvoice}
        binding={actionBinding}
        page={page}
        createDisabled={!canCreateDraftInCheckout || createDraftPending}
        issueDisabled={!canIssueInvoiceInCheckout || issuePending || Boolean(issueBlocked)}
        createPending={createDraftPending}
        issuePending={issuePending}
        issueBlocked={issueBlocked}
      />
    </div>
  )
}

/** Up-front hint that the order changed after the draft was created. */
function DraftStaleNote({ groups, invoice }: { groups: GroupedCheckoutTask[]; invoice: Invoice | null | undefined }) {
  const { t } = useTranslation('workshop')
  if (!isDraftStale(groups, invoice)) return null
  return (
    <p role='status' className='text-sm text-muted-foreground' data-testid='checkout-draft-stale'>
      {t('checkoutSummary.draftStale')}
    </p>
  )
}

/** Title by state: the billing step, the draft with its number, or the issued invoice with its number. */
function checkoutTitle(
  t: TFunction<'workshop'>,
  activeInvoiceId: string | null | undefined,
  invoice: Invoice | null | undefined,
): string {
  if (!activeInvoiceId) return t('checkoutSummary.title')
  const number = formatInvoiceNumber(invoice)
  return invoice?.status === 'DRAFT'
    ? t('checkoutSummary.titleDraft', { number })
    : invoice
      ? t('checkoutSummary.titleIssued', { number })
      : t('checkoutSummary.title')
}

function RoundingRow({ net, tax, gross }: { net: number; tax: number; gross: number }) {
  const { t } = useTranslation('workshop')
  const rounding = checkoutRounding(net, tax, gross)
  if (rounding === null) return null
  return (
    <div className='flex items-center justify-between text-sm'>
      <span className='text-muted-foreground'>{t('checkoutSummary.rounding')}</span>
      <span>{formatCurrency(rounding)}</span>
    </div>
  )
}

type CheckoutTotalsProps = Pick<
  CheckoutSummaryProps,
  | 'costBearers'
  | 'orderInvoices'
  | 'totals'
  | 'groupedCheckoutTasks'
>

/** AUT-4368: one VAT line per rate; the footer of a phone shows only the gross. */
function CheckoutVatRows({ groups, totals }: { groups: GroupedCheckoutTask[]; totals: CheckoutBilling }) {
  const { t } = useTranslation(['workshop', 'sales'])
  const buckets = checkoutVatBuckets(groups, totals.tax, totals.shopSupplies)
  const rows =
    buckets && buckets.length > 1
      ? buckets.map(({ rate, tax }) => ({ key: rate, label: t('sales:orders.totals.tax', { rate }), tax }))
      : [{ key: 0, label: t('checkoutSummary.vat'), tax: totals.tax }]
  return rows.map((row) => (
    <div key={row.key} className='flex items-center justify-between text-sm' data-testid='checkout-summary-vat'>
      <span className='text-muted-foreground'>{row.label}</span>
      <span>{formatCheckoutAmount(row.tax)}</span>
    </div>
  ))
}

/**
 * With several payers the amounts per cost bearer. Else the footer already shows the totals: only what it cannot show
 * stands here, the discounts, and on a phone net and VAT.
 */
function CheckoutTotals({
  costBearers,
  orderInvoices = [],
  totals,
  groupedCheckoutTasks,
}: CheckoutTotalsProps) {
  const { t } = useTranslation('workshop')
  if (costBearers) {
    return (
      <div className='flex justify-end'>
        <CostBearerTotals view={costBearers} invoices={orderInvoices} />
      </div>
    )
  }
  return (
    <div className={cn('flex justify-end', totals.discountTotal === 0 && 'md:hidden')}>
      <div className='w-full max-w-sm space-y-1.5 md:pr-4'>
        {totals.discountTotal !== 0 && (
          <>
            <div className='flex items-center justify-between text-sm'>
              <span className='text-muted-foreground'>{t('checkoutSummary.subtotal')}</span>
              <span>{formatCurrency(totals.subtotal)}</span>
            </div>
            <div className='flex items-center justify-between text-sm'>
              <span className='text-muted-foreground'>{t('checkoutSummary.totalDiscounts')}</span>
              <span>-{formatCurrency(totals.discountTotal)}</span>
            </div>
          </>
        )}
        <div className='flex items-center justify-between text-sm'>
          <span className='text-muted-foreground'>{t('checkoutSummary.net')}</span>
          <span>{formatCurrency(totals.net)}</span>
        </div>
        <CheckoutVatRows groups={groupedCheckoutTasks} totals={totals} />
        <RoundingRow net={totals.net} tax={totals.tax} gross={totals.gross} />
        <div className='border-t pt-2 mt-2 flex items-center justify-between text-sm font-semibold'>
          <span>{t('checkoutSummary.total')}</span>
          <span>{formatCheckoutAmount(totals.gross)}</span>
        </div>
      </div>
    </div>
  )
}

export function CheckoutSummary(
  props: CheckoutSummaryProps &
    CheckoutActionBindingProps & {
      onClose: () => void
      /** Below the title: why a draft is blocked, missing references. */
      notices?: ReactNode
    },
) {
  const {
    onClose,
    notices,
    isInvoiceLoading,
    canIssueInvoiceInCheckout,
    activeInvoiceId,
    fetchedInvoice,
    isLocked,
    invoiceWarning,
    groupedCheckoutTasks,
    expandedTaskGroups,
    taskDiscountOverrides,
    onToggleGroup,
    onTaskDiscountValueChange,
    onLineDiscountTypeChange,
    onLineDiscountValueChange,
    onReopenTask,
    actionBinding,
    totals,
  } = props
  const { t } = useTranslation('workshop')
  const page = { reopenTask: onReopenTask }

  return (
    <section className='space-y-4'>
      <div className='flex flex-wrap items-center gap-2'>
        <div className='mr-auto flex items-center gap-2'>
          <h2 className='text-lg font-semibold tracking-tight'>{checkoutTitle(t, activeInvoiceId, fetchedInvoice)}</h2>
          <InfoHint label={t('checkoutSummary.infoLabel')} data-testid='checkout-summary-hint'>
            {t('checkoutSummary.infoText')}
          </InfoHint>
          {isInvoiceLoading && activeInvoiceId ? (
            <span className='text-xs text-muted-foreground'>{t('checkoutSummary.loadingInvoice')}</span>
          ) : null}
        </div>
        <div className='flex flex-wrap items-center gap-2 empty:hidden max-md:order-last max-md:w-full'>
          <DraftMaintenanceButtons
            actionBinding={actionBinding}
            activeInvoiceId={activeInvoiceId}
            fetchedInvoice={fetchedInvoice}
            canChange={canIssueInvoiceInCheckout}
          />
        </div>
        <WorkOrderDetailActionButton
          binding={actionBinding}
          actionId={ENTITY_ACTION_IDS.workOrderCheckout}
          page={{ toggleCheckout: onClose }}
          variant='ghost'
          size='icon'
          icon={X}
          iconClassName='size-4'
          label=''
          aria-label={t('checkout.close')}
          title={t('checkout.close')}
          className='size-9 max-md:size-11'
        />
      </div>
      {notices}
        <DraftStaleNote groups={groupedCheckoutTasks} invoice={fetchedInvoice} />
        {invoiceWarning}
        {!isLocked && <UnpricedLinesNote lines={unpricedCheckoutLines(groupedCheckoutTasks)} testId='checkout-unpriced-lines' />}
        <p className='text-xs text-muted-foreground md:hidden' data-testid='checkout-task-discount-caption'>
          {t('checkoutSummary.taskDiscountCaption')}
        </p>
        <div className='rounded-xl border overflow-hidden'>
          <Table className='max-md:block max-md:[&_thead]:hidden max-md:[&_tbody]:block max-md:[&_tr]:flex max-md:[&_tr]:flex-wrap max-md:[&_tr]:items-center max-md:[&_tr]:gap-x-4 max-md:[&_tr]:px-3 max-md:[&_tr]:py-2 max-md:[&_td]:p-0 max-md:[&_td]:py-1'>
            <TableHeader>
              <TableRow>
                <TableHead>{t('checkoutSummary.colItem')}</TableHead>
                <TableHead className='text-right md:w-[90px]'>{t('checkoutSummary.colQty')}</TableHead>
                <TableHead className='text-right md:w-[140px]'>{t('checkoutSummary.colUnitPrice')}</TableHead>
                <TableHead className='text-right md:w-[260px]'>{t('checkoutSummary.colDiscount')}</TableHead>
                <TableHead className='text-right md:w-[160px]'>{t('checkoutSummary.colNet')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groupedCheckoutTasks.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className='text-center text-sm text-muted-foreground py-6 max-md:basis-full'>
                    {t('checkoutSummary.empty')}
                  </TableCell>
                </TableRow>
              )}
              {groupedCheckoutTasks.map(({ task, lines, netTotal }) => {
                const taskDiscountPercent = taskDiscountOverrides[task.id] ?? sharedTaskPercent(lines)
                const isExpanded = expandedTaskGroups[task.id] === true
                return (
                  <Fragment key={task.id}>
                    <TableRow className='bg-muted/40'>
                      <TableCell colSpan={3} className='max-md:basis-full'>
                        <div className='flex items-center justify-between gap-2'>
                          <div className='flex items-center gap-1'>
                            {/* Expands the line rows: a view disclosure like the task rows, not a record action. */}
                            <button
                              type='button'
                              className={cn(
                                buttonVariants({ variant: 'ghost', size: 'icon' }),
                                'h-7 w-7 max-md:size-11',
                              )}
                              aria-expanded={isExpanded}
                              aria-label={
                                isExpanded
                                  ? t('checkoutSummary.collapse', { task: task.title })
                                  : t('checkoutSummary.expand', { task: task.title })
                              }
                              onClick={() => onToggleGroup(task.id)}
                            >
                              {isExpanded ? (
                                <ChevronDown className='h-4 w-4 text-muted-foreground' />
                              ) : (
                                <ChevronRight className='h-4 w-4 text-muted-foreground' />
                              )}
                            </button>
                            <button
                              type='button'
                              className='font-semibold text-left max-md:min-h-11'
                              onClick={() => onToggleGroup(task.id)}
                            >
                              {task.title}
                            </button>
                          </div>
                          {!isLocked && (
                            <WorkOrderDetailActionButton
                              binding={actionBinding}
                              actionId={`${ENTITY_ACTION_IDS.workOrderReopenTask}.${sanitizeActionIdSegment(task.id)}`}
                              page={page}
                              variant='ghost'
                              size='sm'
                              showIcon={false}
                              label={t('checkoutSummary.reopenTask')}
                              className='h-7 px-2 max-md:min-h-11'
                            />
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className='flex justify-end'>
                          <CheckoutDiscountInput
                            value={taskDiscountPercent}
                            onChange={(e) => onTaskDiscountValueChange(task.id, e.target.value)}
                            className='pr-6'
                            mode='PERCENTAGE'
                            percentSuffix
                            aria-label={t('checkoutSummary.taskDiscountFor', { task: task.title })}
                            disabled={isLocked || !lines.some(takesDiscount)}
                          />
                        </div>
                      </TableCell>
                      <TableCell className='text-right font-semibold max-md:ml-auto'>
                        {formatCurrency(netTotal)}
                      </TableCell>
                    </TableRow>

                    {isExpanded && lines.map((line) => (
                      <TableRow key={line.rowKey}>
                        <TableCell className='max-md:basis-full'>
                          <div className='text-sm font-medium'>{stripLeadingNoBrand(line.lineItem.description)}</div>
                          <div className='text-xs text-muted-foreground'>
                            {t('checkoutSummary.lineMeta', {
                              type: t(`taskLineEditor.type.${line.lineItem.type}`),
                              itemNo:
                                line.lineItem.itemNo || t('checkoutSummary.missingItemNo'),
                            })}
                          </div>
                        </TableCell>
                        <TableCell className={cn('text-right', mobileLabel)} data-label={t('checkoutSummary.colQty')}>{line.lineItem.qty}</TableCell>
                        <TableCell className={cn('text-right', mobileLabel)} data-label={t('checkoutSummary.colUnitPrice')}>
                          {formatCurrency(line.lineItem.unitPrice)}
                        </TableCell>
                        <TableCell className={cn('max-md:order-last max-md:basis-full', mobileLabel)} data-label={t('checkoutSummary.colDiscount')}>
                          <div className='flex items-start justify-end gap-2'>
                            <Select
                              value={line.discount.type ?? 'NONE'}
                              onValueChange={(value) => onLineDiscountTypeChange(line.rowKey, value)}
                              disabled={isLocked || !takesDiscount(line)}
                            >
                              <SelectTrigger className='h-8 w-full min-w-0 text-xs max-md:h-11 md:w-[110px]'>
                                <SelectValue placeholder={t('checkoutSummary.noDiscount')} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value='NONE'>{t('checkoutSummary.discountNone')}</SelectItem>
                                <SelectItem value='PERCENTAGE'>%</SelectItem>
                                <SelectItem value='FLAT_AMOUNT'>EUR</SelectItem>
                              </SelectContent>
                            </Select>
                          <CheckoutDiscountInput
                            value={line.discount.value}
                            onChange={(e) => onLineDiscountValueChange(line.rowKey, e.target.value)}
                            mode={line.discount.type}
                            lineAmount={line.baseAmount}
                            disabled={isLocked || !takesDiscount(line)}
                          />
                        </div>
                      </TableCell>
                      <TableCell className={cn('text-right font-medium max-md:ml-auto', mobileLabel)} data-label={t('checkoutSummary.colNet')}>
                        {formatCurrency(line.lineNet)}
                      </TableCell>
                    </TableRow>
                    ))}
                  </Fragment>
                )
              })}
              <CheckoutShopSuppliesRow shopSupplies={totals.shopSupplies} />
            </TableBody>
          </Table>
        </div>

        <CheckoutInvoiceDiscount invoice={fetchedInvoice} locked={isLocked} onSave={props.onSaveInvoiceDiscount} onInvalid={props.onInvoiceDiscountInvalid} upcomingDiscount={props.upcomingDiscount} />
        <CheckoutTotals {...props} />
    </section>
  )
}
