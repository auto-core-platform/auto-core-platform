import { generateId } from '@/lib/id'
import { useEffect, useState } from 'react'
import { MinusCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useDeductionAccounts, type DeductionAccount } from '@/api/workshop-deductions'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { readAmount } from '@/lib/amount-input'
import { consumePendingDeductionDialog, onDeductionDialogRequest } from './deduction-request'
import { TASK_TOOL } from './task-detail-look'
import type { TaskLineItem } from './TaskLineItemEditor'

const REASON_ID = 'deduction-add-reason'

/** Adds a deduction line (free text, reason, revenue account) to one task (AUT-4378). */
export function DeductionDialog({
  taskId,
  onAdd,
}: {
  taskId: string
  onAdd: (line: TaskLineItem) => void
}) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(() => consumePendingDeductionDialog(taskId))
  useEffect(
    () =>
      onDeductionDialogRequest((requested) => {
        if (requested === taskId && consumePendingDeductionDialog(taskId)) setOpen(true)
      }),
    [taskId],
  )
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className={TASK_TOOL} data-testid={`task-deduction-trigger-${taskId}`}>
          <MinusCircle className="max-sm:hidden" aria-hidden="true" />
          {t('taskList.tools.deduction')}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('deduction.add')}</DialogTitle>
          <DialogDescription className="sr-only">{t('deduction.srPurpose')}</DialogDescription>
        </DialogHeader>
        {open && (
          <DeductionForm
            onAdd={(line) => {
              onAdd(line)
              setOpen(false)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

type Draft = { text: string; amount: string; reason: string; accountId: string }

/** The first thing still missing, as the line under the button. */
function missingField(draft: Draft): 'text' | 'amount' | 'reason' | 'account' | null {
  if (!draft.text.trim()) return 'text'
  if (!((readAmount(draft.amount) ?? 0) > 0)) return 'amount'
  if (!draft.reason.trim()) return 'reason'
  return draft.accountId ? null : 'account'
}

/** A gross amount the customer gets off; the server works out the net price from the VAT rate. */
function toLine(draft: Draft): TaskLineItem {
  const gross = -(readAmount(draft.amount) as number)
  const text = draft.text.trim()
  return {
    id: `li-${generateId()}`,
    type: 'FEE',
    itemNo: text,
    description: text,
    qty: 1,
    unitPrice: gross,
    grossUnitPrice: gross,
    deductionReason: draft.reason.trim(),
    revenueGroupId: Number(draft.accountId),
  }
}

function DeductionForm({ onAdd }: { onAdd: (line: TaskLineItem) => void }) {
  const { t } = useTranslation('workshop')
  const [draft, setDraft] = useState<Draft>({ text: '', amount: '', reason: '', accountId: '' })
  const accounts = useDeductionAccounts(true)
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }))
  const missing = missingField(draft)
  const disabledReason = missing ? t(`deduction.missing.${missing}`) : null

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!missing) onAdd(toLine(draft))
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="deduction-text" className={REQUIRED_LABEL_CLASS}>{t('deduction.text')}</Label>
        <Input
          id="deduction-text"
          aria-required="true"
          maxLength={200}
          value={draft.text}
          onChange={(event) => set({ text: event.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="deduction-amount" className={REQUIRED_LABEL_CLASS}>{t('deduction.amount')}</Label>
        <MoneyInput
          id="deduction-amount"
          aria-required="true"
          value={draft.amount}
          onValueChange={(amount) => set({ amount })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="deduction-reason" className={REQUIRED_LABEL_CLASS}>{t('deduction.reason')}</Label>
        <Input
          id="deduction-reason"
          aria-required="true"
          maxLength={300}
          value={draft.reason}
          onChange={(event) => set({ reason: event.target.value })}
        />
      </div>
      <AccountField accounts={accounts} value={draft.accountId} onChange={(accountId) => set({ accountId })} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="min-h-11">{t('deduction.cancel')}</Button>
        </DialogClose>
        <div className="flex flex-col gap-1">
          <Button
            type="submit"
            className="min-h-11"
            disabled={missing !== null}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, disabledReason)}
          >
            {t('deduction.submit')}
          </Button>
          <DisabledReason id={REASON_ID} reason={disabledReason} />
        </div>
      </DialogFooter>
    </form>
  )
}

function AccountField({
  accounts,
  value,
  onChange,
}: {
  accounts: { data?: DeductionAccount[]; isError: boolean }
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('workshop')
  const message = accounts.isError
    ? t('deduction.accountsFailed')
    : accounts.data?.length === 0
      ? t('deduction.noAccounts')
      : null
  return (
    <div className="space-y-2">
      <Label htmlFor="deduction-account" className={REQUIRED_LABEL_CLASS}>{t('deduction.account')}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="deduction-account" aria-required="true">
          <SelectValue placeholder={t('deduction.accountPlaceholder')} />
        </SelectTrigger>
        <SelectContent>
          {(accounts.data ?? []).map((account) => (
            <SelectItem key={account.id} value={String(account.id)}>
              {account.name} ({account.accountNumber})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {message && <p role="alert" className="text-xs text-destructive">{message}</p>}
    </div>
  )
}
