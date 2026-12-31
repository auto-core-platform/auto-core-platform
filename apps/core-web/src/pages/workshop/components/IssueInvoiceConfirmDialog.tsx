import { Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { missingReading } from '@/features/workshop/intake-values'
import { useZeroTotalConfirm } from '../hooks/useZeroTotalConfirm'
import { UnpricedLinesNote } from './UnpricedLinesNote'
import { unpricedInvoiceLines } from './unpriced-lines'
import { InvoiceNumberSettingsLink } from '@/components/sales/InvoiceNumberSettingsLink'
import { TaxCaseAccountLink } from '@/components/sales/TaxCaseAccountLink'
import type { InvoiceSettingsNotice } from '@/lib/invoice-settings-notice'
import { formatCurrency } from '@/lib/utils'
import type { Invoice, WorkshopTask } from '@/api/types'
import {
  isAddressField,
  missingCustomerFieldLabels,
  type MissingCustomerField,
} from '@/lib/customer-identity-error'

export interface IssueInvoiceTotals {
  discount: number
  net: number
  tax: number
  gross: number
}

interface IssueInvoiceConfirmDialogProps {
  open: boolean
  invoice: Invoice | null | undefined
  totals: IssueInvoiceTotals
  isIssuing: boolean
  /** Customer fields the server named as missing after a failed issue (422 CUSTOMER_IDENTITY_INCOMPLETE). */
  missingFields?: MissingCustomerField[]
  /** Set after an issue refused for something that is fixed in the settings. */
  settingsNotice?: InvoiceSettingsNotice | null
  /** Status of the order's loaner; a car that is still out is asked about before invoicing. */
  loanerStatus?: string
  /** The order's tasks, to tell its package text lines from lines without a price. */
  orderTasks?: WorkshopTask[]
  /** The order's km and fuel, to remind of values ticked "not readable" (AUT-3912). */
  readings?: Parameters<typeof missingReading>[0]
  /** AUT-4065: the draft as the customer would get it, before the number is assigned. */
  previewButton?: ReactNode
  onCancel: () => void
  onConfirm: () => void
}

function recipientName(customer: Invoice['customer'] | undefined): string {
  if (!customer) return ''
  if (customer.type === 'COMPANY' && customer.company_name) return customer.company_name
  return `${customer.first_name} ${customer.last_name}`.trim()
}

function SummaryRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? 'flex justify-between gap-4 font-semibold' : 'flex justify-between gap-4'}>
      <dt className='text-muted-foreground'>{label}</dt>
      <dd className='tabular-nums'>{value}</dd>
    </div>
  )
}

const ZERO_REASON_ID = 'issue-confirm-zero-reason'

function ZeroTotalConfirm({ confirmed, onChange }: { confirmed: boolean; onChange: (value: boolean) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <label className='flex min-h-11 items-center gap-2 text-sm font-medium'>
      <Checkbox
        checked={confirmed}
        onCheckedChange={(value) => onChange(value === true)}
        data-testid='issue-confirm-zero-total'
      />
      {t('issueConfirm.zeroTotal')}
    </label>
  )
}

/** What to check before issuing: a loaner still out, and km or fuel still missing (AUT-3912). */
function PreIssueReminders({ loanerStatus, readings }: Pick<IssueInvoiceConfirmDialogProps, 'loanerStatus' | 'readings'>) {
  const { t } = useTranslation('workshop')
  const missing = [
    readings && missingReading(readings, 'odometer') && t('orderHeader.intakeValues.missingOdometer'),
    readings && missingReading(readings, 'fuelLevel') && t('orderHeader.intakeValues.missingFuel'),
  ].filter(Boolean)
  return (
    <>
      {loanerStatus === 'HANDED_OVER' && (
        <Alert data-testid='issue-confirm-loaner-out'>{t('issueConfirm.loanerOut')}</Alert>
      )}
      {missing.length > 0 && (
        <Alert data-testid='issue-confirm-missing-readings'>
          {t('issueConfirm.readingsMissing', { values: missing.join(', ') })}
        </Alert>
      )}
    </>
  )
}

/** Why the last issue attempt was refused, where the user can fix it. */
function IssueFailureNotes({
  missingFields,
  customerId,
  settingsNotice,
}: {
  missingFields: MissingCustomerField[]
  customerId: string | undefined
  settingsNotice: InvoiceSettingsNotice | null | undefined
}) {
  const { t } = useTranslation(['workshop', 'common', 'customers'])
  return (
    <>
      {missingFields.length > 0 && (
        <Alert variant='destructive' data-testid='issue-confirm-customer-incomplete' className='space-y-2'>
          <p>
            {t('workshop:issueConfirm.customerIncomplete', {
              fields: missingCustomerFieldLabels(missingFields, (key) => t(key)),
            })}
          </p>
          {customerId && (
            <Link
              to={`/customers/${encodeURIComponent(customerId)}`}
              className='inline-flex min-h-11 items-center font-medium underline underline-offset-2'
            >
              {missingFields.some(isAddressField)
                ? t('workshop:issueConfirm.addAddress')
                : t('workshop:issueConfirm.openCustomer')}
            </Link>
          )}
        </Alert>
      )}
      {settingsNotice?.reason === 'taxCaseAccount' && (
        <Alert variant='destructive' className='space-y-2'>
          <p>{settingsNotice.message}</p>
          <TaxCaseAccountLink to={settingsNotice.settingsPath} />
        </Alert>
      )}
      {settingsNotice?.reason === 'numberTaken' && (
        <Alert variant='destructive' data-testid='issue-confirm-number-taken' className='space-y-2'>
          <p>{settingsNotice.message}</p>
          <InvoiceNumberSettingsLink to={settingsNotice.settingsPath} />
        </Alert>
      )}
    </>
  )
}

/**
 * Cancel, the draft preview and the issue button with the reason that locks it. On a phone cancel and preview
 * share one row, so the preview does not push "Abbrechen" down under the toast of a refused issue.
 */
function IssueConfirmFooter({
  isIssuing,
  zeroReason,
  previewButton,
  onConfirm,
}: Pick<IssueInvoiceConfirmDialogProps, 'isIssuing' | 'previewButton' | 'onConfirm'> & { zeroReason: string | null }) {
  const { t } = useTranslation(['workshop', 'common'])
  return (
    <AlertDialogFooter className='max-sm:grid max-sm:grid-cols-2 max-sm:gap-2'>
      {/* Without a preview cancel keeps the whole row. */}
      <AlertDialogCancel disabled={isIssuing} className='max-sm:mt-0 max-sm:min-h-11 max-sm:[&:nth-last-child(2)]:col-span-2'>
        {t('common:actions.cancel')}
      </AlertDialogCancel>
      {previewButton}
      <div className='flex flex-col gap-1 max-sm:order-first max-sm:col-span-2'>
        <Button
          type='button'
          className='max-sm:min-h-11'
          disabled={isIssuing || Boolean(zeroReason)}
          aria-busy={isIssuing}
          aria-describedby={disabledReasonDescribedBy(ZERO_REASON_ID, zeroReason)}
          onClick={onConfirm}
        >
          {isIssuing ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : null}
          {t('workshop:checkoutSummary.issue')}
        </Button>
        <DisabledReason id={ZERO_REASON_ID} reason={zeroReason} className='text-center' />
      </div>
    </AlertDialogFooter>
  )
}

/** Summary and confirmation before the final invoice number is assigned from the checkout. */
export function IssueInvoiceConfirmDialog({
  open,
  invoice,
  totals,
  isIssuing,
  missingFields = [],
  settingsNotice,
  loanerStatus,
  orderTasks,
  readings,
  previewButton,
  onCancel,
  onConfirm,
}: IssueInvoiceConfirmDialogProps) {
  const { t } = useTranslation(['workshop', 'common', 'customers'])
  const zero = useZeroTotalConfirm(open, totals.gross)
  const zeroReason = zero.missing ? t('workshop:issueConfirm.zeroTotalMissing') : null
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !isIssuing && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('workshop:checkoutSummary.issue')}</AlertDialogTitle>
          <AlertDialogDescription>{t('workshop:issueConfirm.finalNote')}</AlertDialogDescription>
        </AlertDialogHeader>
        <dl className='space-y-1 text-sm' data-testid='issue-confirm-summary'>
          <SummaryRow label={t('workshop:issueConfirm.recipient')} value={recipientName(invoice?.customer) || '–'} />
          {totals.discount > 0 && (
            <SummaryRow label={t('workshop:checkoutSummary.colDiscount')} value={`−${formatCurrency(totals.discount)}`} />
          )}
          <SummaryRow label={t('workshop:checkoutSummary.net')} value={formatCurrency(totals.net)} />
          <SummaryRow label={t('workshop:checkoutSummary.vat')} value={formatCurrency(totals.tax)} />
          <SummaryRow label={t('workshop:estimateList.columns.total')} value={formatCurrency(totals.gross)} strong />
        </dl>
        <UnpricedLinesNote lines={unpricedInvoiceLines(invoice, orderTasks)} testId='issue-confirm-unpriced-lines' />
        {zero.isZero && <ZeroTotalConfirm confirmed={zero.confirmed} onChange={zero.setConfirmed} />}
        <PreIssueReminders loanerStatus={loanerStatus} readings={readings} />
        <IssueFailureNotes missingFields={missingFields} customerId={invoice?.customer?.id} settingsNotice={settingsNotice} />
        <IssueConfirmFooter isIssuing={isIssuing} zeroReason={zeroReason} previewButton={previewButton} onConfirm={onConfirm} />
      </AlertDialogContent>
    </AlertDialog>
  )
}
