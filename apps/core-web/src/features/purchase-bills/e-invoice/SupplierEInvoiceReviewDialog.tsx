import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { SupplierEInvoiceConfirmCode, SupplierEInvoiceDetail } from '@/api/supplier-e-invoices'
import { VendorCombobox } from '@/components/purchase-invoices/VendorCombobox'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createSupplierEInvoiceActions,
  type SupplierEInvoiceRunContext,
} from '@/features/actions/supplier-e-invoice-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { formatIsoDateOnly } from '@/lib/format'
import { getErrorMessage } from '@/lib/error-utils'
import { EInvoiceAttachCompare } from './EInvoiceAttachCompare'
import { ReviewEInvoiceDownloads } from './EInvoiceDownloads'
import { EInvoiceFindings } from './EInvoiceFindings'
import { EInvoiceBankWarning, EInvoicePrepaidNote, EInvoiceWarning } from './EInvoiceWarnings'
import { formatFileAmount } from './file-amount'
import { useEInvoiceReview, type EInvoiceReview } from './useEInvoiceReview'

const NO_RECORD = {}
type StepActions = ReturnType<typeof createSupplierEInvoiceActions>
const NO_ACTIONS: StepActions[keyof StepActions][] = []

const CONFIRM_KEYS = {
  RECIPIENT_MISMATCH: 'purchaseBills.eInvoice.confirm.RECIPIENT_MISMATCH',
  REFERENCE_CONFLICT: 'purchaseBills.eInvoice.confirm.REFERENCE_CONFLICT',
  PREPAID_AMOUNT: 'purchaseBills.eInvoice.confirm.PREPAID_AMOUNT',
  SELLER_MISMATCH: 'purchaseBills.eInvoice.confirm.SELLER_MISMATCH',
  SELLER_UNPROVEN: 'purchaseBills.eInvoice.confirm.SELLER_UNPROVEN',
} as const satisfies Record<SupplierEInvoiceConfirmCode, string>

function ReviewFacts({ receipt }: { receipt: SupplierEInvoiceDetail }) {
  const { t } = useTranslation('finance')
  const { facts } = receipt
  const rows = [
    { label: t('purchaseBills.eInvoice.review.seller'), value: facts.sellerName ?? '–' },
    { label: t('purchaseBills.eInvoice.review.number'), value: facts.invoiceNumber ?? '–' },
    { label: t('purchaseBills.eInvoice.review.date'), value: formatIsoDateOnly(facts.issueDate) },
    { label: t('purchaseBills.eInvoice.review.total'), value: formatFileAmount(facts.grandTotal, facts.currency) },
    { label: t('purchaseBills.eInvoice.review.sellerVatId'), value: facts.sellerVatId ?? '–' },
    { label: t('purchaseBills.eInvoice.review.file'), value: receipt.filename },
  ]
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
      {rows.map((row) => (
        <div key={row.label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{row.label}</dt>
          <dd className="break-words text-sm font-medium">{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Prefilled only for one clear match; without a choice nothing can be created. */
function VendorField({ review, receipt }: { review: EInvoiceReview; receipt: SupplierEInvoiceDetail }) {
  const { t } = useTranslation('finance')
  const id = useId()
  const hints = {
    ONE: null,
    NONE: t('purchaseBills.eInvoice.review.vendorNone'),
    SEVERAL: t('purchaseBills.eInvoice.review.vendorSeveral'),
  }
  const hint = review.vendorId ? null : hints[receipt.vendorSuggestion]
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {t('columns.vendor')}
      </Label>
      <VendorCombobox
        value={review.vendorId}
        onChange={review.chooseVendor}
        triggerProps={{ id, 'aria-required': true, 'aria-describedby': hint ? `${id}-hint` : undefined }}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}

function ReviewWarnings({ receipt }: { receipt: SupplierEInvoiceDetail }) {
  const { t } = useTranslation('finance')
  const { sellerMismatch, bankMismatch } = receipt
  return (
    <>
      {sellerMismatch && (
        <EInvoiceWarning>
          {t('purchaseBills.eInvoice.review.sellerMismatch', {
            file: sellerMismatch.fileVatId,
            vendor: sellerMismatch.vendorVatId,
          })}
        </EInvoiceWarning>
      )}
      {bankMismatch && <EInvoiceBankWarning mismatch={bankMismatch} />}
      <EInvoicePrepaidNote prepaid={receipt.prepaidAmount} payable={receipt.payableAmount} />
    </>
  )
}

function Confirmations({ review }: { review: EInvoiceReview }) {
  const { t } = useTranslation('finance')
  const id = useId()
  return (
    <>
      {review.confirmations.map((code) => (
        <div key={code} className="flex min-h-11 items-center gap-3">
          <Checkbox
            id={`${id}-${code}`}
            aria-required
            checked={review.confirmed.includes(code)}
            onCheckedChange={(checked) => review.setConfirmation(code, checked === true)}
          />
          <Label htmlFor={`${id}-${code}`} className={REQUIRED_LABEL_CLASS}>
            {t(CONFIRM_KEYS[code])}
          </Label>
        </div>
      ))}
    </>
  )
}

/** The bill that already carries this number and cannot take the file. */
function ExistingBill({ receipt }: { receipt: SupplierEInvoiceDetail }) {
  const { t } = useTranslation('finance')
  const bill = receipt.existingBill
  return (
    <div className="space-y-2">
      {bill && (
        <p className="text-sm">
          {t('purchaseBills.eInvoice.review.existing', { number: bill.vendorInvoiceNumber, vendor: bill.vendorName })}
        </p>
      )}
      <Button variant="outline" className="min-h-11" asChild>
        <Link to={`/purchase-bills/${receipt.purchaseInvoiceId ?? bill?.id}`}>
          {t('purchaseBills.eInvoice.review.openBill')}
        </Link>
      </Button>
    </div>
  )
}

function ReviewBody({ review, receipt }: { review: EInvoiceReview; receipt: SupplierEInvoiceDetail }) {
  const { step } = review
  const isAttach = step === 'attach'
  // A supplier chosen here can always be changed again, also when it already has this bill.
  const canChangeVendor = review.isVendorChosen && (isAttach || step === 'existing')
  const needsVendor = step === 'draft' || (isAttach && receipt.vendorSuggestion !== 'ONE') || canChangeVendor
  return (
    <div className="space-y-4">
      <ReviewFacts receipt={receipt} />
      <EInvoiceFindings findings={receipt.findings} />
      {needsVendor && <VendorField review={review} receipt={receipt} />}
      {(step === 'draft' || isAttach) && <ReviewWarnings receipt={receipt} />}
      {isAttach && receipt.existingBill && <EInvoiceAttachCompare facts={receipt.facts} bill={receipt.existingBill} />}
      {(step === 'existing' || step === 'linked') && <ExistingBill receipt={receipt} />}
      <Confirmations review={review} />
      <ReviewEInvoiceDownloads receipt={receipt} />
    </div>
  )
}

function currentStep(actions: StepActions, review: EInvoiceReview) {
  if (review.step === 'draft') return { action: actions.createDraft, run: review.createDraft }
  if (review.step === 'attach') return { action: actions.attach, run: review.attach }
  return review.step === 'recheck' ? { action: actions.recheck, run: review.recheck } : null
}

/** Main button of the current step. Cmd+K offers it only while the button can be clicked. */
function useStepAction(review: EInvoiceReview, access: Access) {
  const { t } = useTranslation('finance')
  const actions = useMemo(() => createSupplierEInvoiceActions(t), [t])
  const step = currentStep(actions, review)
  const action = step?.action
  const run = useStableRun(() => step?.run())
  const runContext = useMemo<SupplierEInvoiceRunContext>(() => ({ run }), [run])
  const isReady = review.blockedReason === null && !review.isPending
  const offered = useMemo(() => (action && isReady ? [action] : NO_ACTIONS), [action, isReady])
  usePublishPageActions(offered, NO_RECORD, runContext, access)
  return { action, runContext }
}

function ReviewContent({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const reasonId = useId()
  const review = useEInvoiceReview(id)
  const { receipt, query } = review
  const { action, runContext } = useStepAction(review, access)
  const reason = action?.isAllowed(access) ? review.blockedReason : null

  return (
    <DialogContent className="sm:max-w-xl" aria-describedby={undefined}>
      <DialogHeader>
        <DialogTitle>{t('purchaseBills.eInvoice.review.title')}</DialogTitle>
      </DialogHeader>
      {query.isPending && (
        <p className="text-sm text-muted-foreground">{t('purchaseBills.eInvoice.review.loading')}</p>
      )}
      {!receipt && query.isError && (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(query.error, t('purchaseBills.eInvoice.review.loadFailed'))}
        </p>
      )}
      {receipt && <ReviewBody review={review} receipt={receipt} />}
      <DialogFooter className="gap-2 sm:items-start">
        <Button type="button" variant="outline" className="min-h-11 sm:min-h-10" onClick={onClose}>
          {t('actions.cancel')}
        </Button>
        {action && (
          <div className="flex min-w-0 flex-col gap-1 sm:items-end">
            <RegistryActionButton
              action={action}
              record={NO_RECORD}
              runContext={runContext}
              access={access}
              variant="default"
              className="min-h-11 sm:min-h-10"
              loading={review.isPending}
              disabled={reason !== null}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
            />
            <DisabledReason id={reasonId} reason={reason} />
          </div>
        )}
      </DialogFooter>
    </DialogContent>
  )
}

/** AUT-4302: check one received e-invoice and make a draft, attach it to a bill, or check it again. */
export function SupplierEInvoiceReviewDialog({ receiptId, onClose }: { receiptId: string | null; onClose: () => void }) {
  return (
    <Dialog open={receiptId !== null} onOpenChange={(open) => !open && onClose()}>
      {receiptId && <ReviewContent key={receiptId} id={receiptId} onClose={onClose} />}
    </Dialog>
  )
}
