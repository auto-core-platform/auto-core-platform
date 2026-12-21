import * as React from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useAddLegalEntityBankAccount,
  useLegalEntityBankAccounts,
  useRemoveLegalEntityBankAccount,
} from '@/api/legal-entity-bank-accounts'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

const INLINE_ERROR_CODES = new Set(['LEGAL_ENTITY_IBAN_IN_USE', 'LEGAL_ENTITY_BANK_ACCOUNT_IBAN_INVALID'])

/** AUT-2922: additional receiving accounts; statements of these accounts can be imported. Invoices keep the main IBAN. */
export function LegalEntityBankAccounts({ legalEntityId }: { legalEntityId: string }) {
  const { t } = useTranslation('settings')
  const accountsQuery = useLegalEntityBankAccounts(legalEntityId)
  const addMutation = useAddLegalEntityBankAccount(legalEntityId)
  const removeMutation = useRemoveLegalEntityBankAccount(legalEntityId)
  const [iban, setIban] = React.useState('')
  const [label, setLabel] = React.useState('')
  const [ibanError, setIbanError] = React.useState<string | null>(null)
  const missingIban = iban.trim() === ''
  const reason = missingIban ? t('legalEntities.bankAccounts.reasonIban') : null

  const handleAdd = async () => {
    setIbanError(null)
    try {
      await addMutation.mutateAsync({ iban: iban.trim(), label: label.trim() || undefined })
      setIban('')
      setLabel('')
      toast.success(t('legalEntities.bankAccounts.added'))
    } catch (error) {
      const code = getErrorCode(error)
      if (code && INLINE_ERROR_CODES.has(code)) {
        setIbanError(getErrorMessage(error, t('legalEntities.bankAccounts.addFailed')))
        return
      }
      toast.error(getErrorMessage(error, t('legalEntities.bankAccounts.addFailed')))
    }
  }

  const handleRemove = async (accountId: string) => {
    try {
      await removeMutation.mutateAsync(accountId)
      toast.success(t('legalEntities.bankAccounts.removed'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('legalEntities.bankAccounts.removeFailed')))
    }
  }

  const accounts = accountsQuery.data ?? []

  return (
    <section
      className="grid gap-3 md:col-span-2"
      aria-labelledby="seller-bank-accounts-heading"
      data-testid="legal-entity-bank-accounts"
    >
      <div className="flex items-center gap-1">
        <h4 id="seller-bank-accounts-heading" className="text-sm font-medium">
          {t('legalEntities.bankAccounts.title')}
        </h4>
        <InfoHint label={t('legalEntities.bankAccounts.hintLabel')}>{t('legalEntities.bankAccounts.accountsInfo')}</InfoHint>
      </div>

      {accountsQuery.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('legalEntities.bankAccounts.loadFailed')}
        </p>
      ) : accounts.length === 0 && !accountsQuery.isLoading ? (
        <p className="text-sm text-muted-foreground">{t('legalEntities.bankAccounts.empty')}</p>
      ) : (
        <ul className="grid gap-2">
          {accounts.map((account) => (
            <li key={account.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
              <div className="min-w-0">
                <p className="break-all font-mono text-sm">{account.iban}</p>
                {account.label ? <p className="truncate text-xs text-muted-foreground">{account.label}</p> : null}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0 max-sm:min-h-11 max-sm:min-w-11"
                aria-label={t('legalEntities.bankAccounts.removeAria', { iban: account.iban })}
                disabled={removeMutation.isPending}
                onClick={() => void handleRemove(account.id)}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="seller-extra-iban" className={REQUIRED_LABEL_CLASS}>
            {t('legalEntities.bankAccounts.ibanLabel')}
          </Label>
          <Input
            id="seller-extra-iban"
            value={iban}
            placeholder={t('legalEntities.bankAccounts.ibanPlaceholder')}
            aria-required
            aria-invalid={ibanError ? true : undefined}
            aria-describedby={ibanError ? 'seller-extra-iban-error' : undefined}
            className="max-sm:min-h-11"
            onChange={(event) => {
              setIban(event.target.value)
              setIbanError(null)
            }}
          />
          {ibanError ? (
            <p id="seller-extra-iban-error" role="alert" className="text-xs text-destructive">
              {ibanError}
            </p>
          ) : null}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-extra-label">{t('legalEntities.bankAccounts.label')}</Label>
          <Input
            id="seller-extra-label"
            value={label}
            maxLength={80}
            className="max-sm:min-h-11"
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
      </div>
      <div className="grid gap-1">
        <Button
          type="button"
          variant="outline"
          className="w-fit max-sm:min-h-11"
          disabled={missingIban || addMutation.isPending}
          aria-describedby={disabledReasonDescribedBy('seller-extra-iban-reason', reason)}
          onClick={() => void handleAdd()}
        >
          {t('legalEntities.bankAccounts.add')}
        </Button>
        <DisabledReason id="seller-extra-iban-reason" reason={reason} />
      </div>
    </section>
  )
}
