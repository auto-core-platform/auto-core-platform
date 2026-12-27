import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { type CashLimits, useSetCashLimits } from '@/api/cash-registers'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { amountToText, readAmount } from '@/lib/amount-input'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format/display'

function LimitsForm({ siteId, limits, onSaved }: { siteId: string; limits: CashLimits; onSaved: () => void }) {
  const { t } = useTranslation('settings')
  const save = useSetCashLimits(siteId)
  const [expense, setExpense] = React.useState(() => amountToText(limits.smallExpense))
  const [difference, setDifference] = React.useState(() => amountToText(limits.countDifference))
  const [privateOwner, setPrivateOwner] = React.useState(limits.privateOwner ?? false)
  const reasonId = React.useId()
  const smallExpense = readAmount(expense)
  const countDifference = readAmount(difference)
  const valid = (amount: number | null | undefined): amount is number => typeof amount === 'number' && amount >= 0
  const invalid = !valid(smallExpense) || !valid(countDifference)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid(smallExpense) || !valid(countDifference)) return
    try {
      await save.mutateAsync({ smallExpense, countDifference, privateOwner })
      toast.success(t('cashRegisters.limits.saved'))
      onSaved()
    } catch (error) {
      toast.error(getErrorMessage(error, t('cashRegisters.limits.saveFailed')))
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4">
      <div className="grid gap-2">
        <Label htmlFor="cash-limit-expense" className={REQUIRED_LABEL_CLASS}>{t('cashRegisters.limits.smallExpense')}</Label>
        <MoneyInput id="cash-limit-expense" aria-required className="max-sm:min-h-11" value={expense} onValueChange={setExpense} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="cash-limit-difference" className={REQUIRED_LABEL_CLASS}>{t('cashRegisters.limits.countDifference')}</Label>
        <MoneyInput id="cash-limit-difference" aria-required className="max-sm:min-h-11" value={difference} onValueChange={setDifference} />
      </div>
      <div className="flex items-center gap-1">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <Checkbox checked={privateOwner} onCheckedChange={(value) => setPrivateOwner(value === true)} />
          {t('cashRegisters.limits.privateOwner')}
        </label>
        <InfoHint label={t('cashRegisters.limits.privateOwner')}>{t('cashRegisters.limits.privateOwnerHint')}</InfoHint>
      </div>
      <DialogFooter>
        <div className="flex flex-col items-end gap-1 max-sm:items-stretch">
          <Button
            type="submit"
            className="max-sm:min-h-11"
            disabled={invalid || save.isPending}
            aria-describedby={invalid ? reasonId : undefined}
          >
            {t('cashRegisters.limits.save')}
          </Button>
          <DisabledReason id={reasonId} reason={invalid ? t('cashRegisters.limits.invalid') : null} />
        </div>
      </DialogFooter>
    </form>
  )
}

function EditLimitsDialog({ siteId, limits }: { siteId: string; limits: CashLimits }) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = React.useState(false)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="max-sm:min-h-11">{t('cashRegisters.limits.edit')}</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('cashRegisters.limits.title')}</DialogTitle>
        </DialogHeader>
        <LimitsForm siteId={siteId} limits={limits} onSaved={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

/** The company's cash limits (AUT-4575); above them a second person confirms. */
export function CashLimitsCard({ siteId, limits, canManage }: { siteId: string; limits: CashLimits; canManage: boolean }) {
  const { t } = useTranslation('settings')
  return (
    <section className="space-y-2 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <h2 className="font-medium">{t('cashRegisters.limits.title')}</h2>
          <InfoHint label={t('cashRegisters.limits.hintLabel')}>{t('cashRegisters.limits.info')}</InfoHint>
        </div>
        {canManage ? <EditLimitsDialog siteId={siteId} limits={limits} /> : null}
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm sm:max-w-xs">
        <dt className="text-muted-foreground">{t('cashRegisters.limits.smallExpense')}</dt>
        <dd className="text-right tabular-nums">{formatCurrency(limits.smallExpense)}</dd>
        <dt className="text-muted-foreground">{t('cashRegisters.limits.countDifference')}</dt>
        <dd className="text-right tabular-nums">{formatCurrency(limits.countDifference)}</dd>
      </dl>
    </section>
  )
}
