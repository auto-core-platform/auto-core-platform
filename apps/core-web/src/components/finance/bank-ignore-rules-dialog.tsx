import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useBankIgnoreRules, useChangeBankIgnoreRule, type BankIgnoreRule } from '@/api/useBankCustomerMoney'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { getErrorMessage } from '@/lib/error-utils'
import { IGNORE_REASON_MAX_LENGTH } from './bank-ignore-reason-dialog'

function RuleRow({ rule }: { rule: BankIgnoreRule }) {
  const { t } = useTranslation(['finance', 'common'])
  const [draft, setDraft] = useState<string | null>(null)
  const change = useChangeBankIgnoreRule()
  const name = rule.counterpartyName ?? t('finance:bankReconciliation.rules.unknown')

  const run = async (reason: string | null) => {
    try {
      await change.mutateAsync({ id: rule.id, reason })
      setDraft(null)
    } catch (error) {
      toast.error(getErrorMessage(error, t('finance:bankReconciliation.money.failed')))
    }
  }

  return (
    <li className="space-y-2 rounded-md border p-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 text-sm">
          <p className="break-words font-medium">
            {name} · {t('finance:bankReconciliation.ibanMask', { last4: rule.ibanLast4 })}
          </p>
          <p className="text-muted-foreground">
            {t(rule.isCredit ? 'finance:bankReconciliation.rules.incoming' : 'finance:bankReconciliation.rules.outgoing')}
            {draft === null ? ` · ${rule.reason}` : ''}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0"
          aria-label={t('finance:bankReconciliation.rules.edit', { name })}
          data-action-exempt="ui-state"
          onClick={() => setDraft(draft === null ? rule.reason : null)}
        >
          <Pencil className="size-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0"
          aria-label={t('finance:bankReconciliation.rules.delete', { name })}
          data-action-id="bankTransaction.ignoreRules"
          disabled={change.isPending}
          onClick={() => void run(null)}
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </Button>
      </div>
      {draft !== null ? (
        <div className="flex gap-2">
          <Input
            className="min-h-11"
            value={draft}
            maxLength={IGNORE_REASON_MAX_LENGTH}
            aria-label={t('finance:bankReconciliation.ignoreDialog.customLabel')}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button
            type="button"
            className="min-h-11"
            data-action-id="bankTransaction.ignoreRules"
            disabled={!draft.trim() || change.isPending}
            onClick={() => void run(draft.trim())}
          >
            {t('common:actions.save')}
          </Button>
        </div>
      ) : null}
    </li>
  )
}

function RuleList() {
  const { t } = useTranslation('finance')
  const rules = useBankIgnoreRules(true)
  if (rules.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {t('bankReconciliation.rules.loadFailed')}
      </p>
    )
  }
  if (!rules.data) return <p className="text-sm text-muted-foreground">{t('bankReconciliation.rules.loading')}</p>
  if (rules.data.length === 0) return <p className="text-sm text-muted-foreground">{t('bankReconciliation.rules.empty')}</p>
  return (
    <ul className="space-y-2">
      {rules.data.map((rule) => (
        <RuleRow key={rule.id} rule={rule} />
      ))}
    </ul>
  )
}

/** AUT-2925: the "always ignore this IBAN" rules; only ignore reasons, never customer money or bonuses. */
export function BankIgnoreRulesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation(['finance', 'common'])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>{t('finance:bankReconciliation.rules.title')}</DialogTitle>
            <InfoHint label={t('finance:bankReconciliation.rules.title')}>{t('finance:bankReconciliation.rules.info')}</InfoHint>
          </div>
        </DialogHeader>
        <RuleList />
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
            {t('common:actions.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
