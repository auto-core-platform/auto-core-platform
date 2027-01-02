import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Loader2 } from 'lucide-react'

import { useBankCollectiveOptions, useConfirmBankCollective, type BankCollectiveOptions } from '@/api/useBankCollective'
import type { BankTransactionItem } from '@/api/useBankReconciliation'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { PurchaseBillHoldMark } from '@/features/purchase-bills/hold/PurchaseBillHoldMark'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatCurrency, formatDate } from '@/lib/format'
import {
  billDraftOf,
  collectiveRequest,
  isCreditSelected,
  summarizeCollective,
  toCents,
  type CollectiveBillDraft,
  type CollectiveDraft,
  type CollectiveSummary,
} from './bank-collective-math'

const EMPTY_DRAFT: CollectiveDraft = { bills: {}, credits: {}, restReason: '', skontoNote: '', holdNote: '' }
const REASON_ID = 'bank-collective-book-reason'

const money = (cents: number) => formatCurrency(cents / 100)

type Change = (next: (draft: CollectiveDraft) => CollectiveDraft) => void

function BillRow({
  bill,
  entry,
  disabled,
  onChange,
}: {
  bill: BankCollectiveOptions['bills'][number]
  entry: CollectiveBillDraft
  disabled: boolean
  onChange: (entry: CollectiveBillDraft) => void
}) {
  const { t } = useTranslation('finance')
  const id = useId()
  const field = (name: 'discount' | 'amount', label: string) => (
    <div className="min-w-0 flex-1 space-y-1">
      <Label htmlFor={`${id}-${name}`} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <MoneyInput
        id={`${id}-${name}`}
        className="min-h-11 tabular-nums sm:min-h-9"
        aria-label={`${label} ${bill.number}`}
        disabled={disabled}
        value={entry[name]}
        onValueChange={(text) => onChange({ ...entry, [name]: text })}
      />
    </div>
  )
  return (
    <li className="space-y-2 p-3">
      <label htmlFor={id} className="flex min-h-11 items-center gap-3 text-sm">
        <Checkbox
          id={id}
          checked={entry.selected}
          disabled={disabled}
          onCheckedChange={(checked) => onChange({ ...entry, selected: checked === true })}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{bill.number}</span>
          <span className="block text-xs text-muted-foreground">
            {t('bankReconciliation.collective.due', { date: formatDate(bill.dueDate) })}
          </span>
          <PurchaseBillHoldMark hold={bill.hold} />
        </span>
        <span className="shrink-0 tabular-nums">{money(toCents(bill.openAmount))}</span>
      </label>
      {entry.selected ? (
        <div className="flex gap-2 pl-7">
          {field('discount', t('bankReconciliation.collective.discount'))}
          {field('amount', t('bankReconciliation.collective.partAmount'))}
        </div>
      ) : null}
    </li>
  )
}

function CreditList({
  options,
  draft,
  disabled,
  change,
}: {
  options: BankCollectiveOptions
  draft: CollectiveDraft
  disabled: boolean
  change: Change
}) {
  const { t } = useTranslation('finance')
  if (!options.credits.length) return null
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-medium">{t('bankReconciliation.collective.credits')}</h3>
      <ul className="divide-y divide-border rounded-md border border-border">
        {options.credits.map((credit) => (
          <li key={credit.creditNoteId}>
            <label className="flex min-h-11 items-center gap-3 px-3 text-sm">
              <Checkbox
                checked={isCreditSelected(credit, draft)}
                disabled={disabled}
                onCheckedChange={(checked) =>
                  change((old) => ({ ...old, credits: { ...old.credits, [credit.creditNoteId]: checked === true } }))
                }
              />
              <span className="min-w-0 flex-1 truncate">{credit.number}</span>
              <span className="shrink-0 tabular-nums">−{money(toCents(credit.remainingAmount))}</span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  )
}

function SumRow({ label, value, strong, testId }: { label: string; value: ReactNode; strong?: boolean; testId?: string }) {
  return (
    <div className={strong ? 'flex justify-between font-semibold' : 'flex justify-between'} data-testid={testId}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  )
}

function Sums({ summary, debit }: { summary: CollectiveSummary; debit: string }) {
  const { t } = useTranslation('finance')
  const net = summary.billCents - summary.discountCents - summary.creditCents
  return (
    <dl className="space-y-0.5 text-sm" aria-live="polite">
      <SumRow label={t('bankReconciliation.collective.billSum')} value={money(summary.billCents)} />
      <SumRow label={t('bankReconciliation.collective.discount')} value={`−${money(summary.discountCents)}`} />
      <SumRow label={t('bankReconciliation.collective.credits')} value={`−${money(summary.creditCents)}`} />
      <SumRow label={t('bankReconciliation.collective.sum')} value={money(net)} testId="bank-collective-sum" strong />
      <SumRow label={t('bankReconciliation.collective.debit')} value={money(toCents(debit))} />
      <SumRow
        label={t('bankReconciliation.collective.difference')}
        value={money(summary.differenceCents)}
        testId="bank-collective-difference"
        strong
      />
    </dl>
  )
}

function RequiredText({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {label}
      </Label>
      <Input
        id={id}
        className="min-h-11 sm:min-h-9"
        maxLength={200}
        aria-required="true"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

function CollectiveForm({
  transaction,
  options,
  onBooked,
}: {
  transaction: BankTransactionItem
  options: BankCollectiveOptions
  onBooked: () => void
}) {
  const { t } = useTranslation('finance')
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const confirm = useConfirmBankCollective(transaction.id, onBooked)
  const summary = summarizeCollective(options, draft, transaction.amount)
  const reason = summary.problem
    ? t(`bankReconciliation.collective.problem.${summary.problem}`, {
        difference: money(Math.abs(summary.differenceCents)),
      })
    : null
  const busy = confirm.isPending

  if (!options.vendorId) {
    return <p className="text-sm text-muted-foreground">{t('bankReconciliation.collective.chooseVendor')}</p>
  }
  if (!options.bills.length) {
    return <p className="text-sm text-muted-foreground">{t('bankReconciliation.collective.noOpenBills')}</p>
  }
  return (
    <>
      <p className="text-xs text-muted-foreground">
        {t(`bankReconciliation.collective.preselection.${options.preselection}`)}
      </p>
      <ul className="divide-y divide-border rounded-md border border-border">
        {options.bills.map((bill) => (
          <BillRow
            key={bill.invoiceId}
            bill={bill}
            entry={billDraftOf(bill, draft)}
            disabled={busy}
            onChange={(entry) => setDraft((old) => ({ ...old, bills: { ...old.bills, [bill.invoiceId]: entry } }))}
          />
        ))}
      </ul>
      <CreditList options={options} draft={draft} disabled={busy} change={setDraft} />
      <div className="sticky bottom-0 -mx-1 space-y-2 border-t border-border bg-background px-1 pt-2">
        <Sums summary={summary} debit={transaction.amount} />
        {summary.needsReason ? (
          <RequiredText
            label={t('bankReconciliation.collective.restReason')}
            value={draft.restReason}
            onChange={(restReason) => setDraft((old) => ({ ...old, restReason }))}
          />
        ) : null}
        {summary.needsNote && options.canOverrideSkonto ? (
          <RequiredText
            label={t('bankReconciliation.collective.skontoNote')}
            value={draft.skontoNote}
            onChange={(skontoNote) => setDraft((old) => ({ ...old, skontoNote }))}
          />
        ) : null}
        {summary.needsHoldNote ? (
          <RequiredText
            label={t('purchaseBills.hold.bankNote')}
            value={draft.holdNote}
            onChange={(holdNote) => setDraft((old) => ({ ...old, holdNote }))}
          />
        ) : null}
        <Button
          className="min-h-11 w-full"
          data-action-id={ENTITY_ACTION_IDS.bankTransactionCollective}
          disabled={busy || Boolean(reason)}
          aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          onClick={() => confirm.mutate(collectiveRequest(options, draft, transaction.version, summary))}
        >
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" aria-hidden="true" />}
          {t('bankReconciliation.collective.book')}
        </Button>
        <DisabledReason id={REASON_ID} reason={reason} />
      </div>
    </>
  )
}

function CollectiveBody({ transaction, onBooked }: { transaction: BankTransactionItem; onBooked: () => void }) {
  const { t } = useTranslation(['finance', 'common'])
  const [vendorId, setVendorId] = useState<string | null>(null)
  const query = useBankCollectiveOptions(transaction.id, vendorId)

  if (query.isError) {
    return (
      <div role="alert" className="space-y-2 text-sm text-destructive">
        <p>{t('finance:bankReconciliation.collective.loadFailed')}</p>
        <Button variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => void query.refetch()}>
          {t('common:actions.retry')}
        </Button>
      </div>
    )
  }
  const options = query.data
  if (!options) return <Skeleton className="h-40 w-full" />
  if (!options.vendors.length) {
    return <p className="text-sm text-muted-foreground">{t('finance:bankReconciliation.collective.noOpenBills')}</p>
  }
  return (
    <>
      <Select value={options.vendorId ?? ''} onValueChange={setVendorId}>
        <SelectTrigger className="min-h-11" aria-label={t('finance:bankReconciliation.collective.vendor')}>
          <SelectValue placeholder={t('finance:bankReconciliation.collective.vendor')} />
        </SelectTrigger>
        <SelectContent>
          {options.vendors.map((vendor) => (
            <SelectItem key={vendor.vendorId} value={vendor.vendorId}>
              {vendor.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {/* Another supplier starts with its own ticks. */}
      <CollectiveForm key={options.vendorId ?? 'none'} transaction={transaction} options={options} onBooked={onBooked} />
    </>
  )
}

/** AUT-4617: one debit of a supplier settles several bills and deducts credits. */
export function BankCollectiveDialog({
  transaction,
  open,
  onOpenChange,
}: {
  transaction: BankTransactionItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('finance')
  if (!transaction) return null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[90dvh] flex-col gap-3 overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>{t('bankReconciliation.collective.title')}</DialogTitle>
          <p className="text-sm text-muted-foreground tabular-nums">
            {transaction.remitter_name ?? t('bankReconciliation.unknownPayee')} · {money(toCents(transaction.amount))}
          </p>
        </DialogHeader>
        <CollectiveBody key={transaction.id} transaction={transaction} onBooked={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
