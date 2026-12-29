import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useApproveLoanerTerms, useLoanerTerms, type LoanerTerms } from '@/api/loaner-protocol'
import type { LegalEntityRecord } from '@/api/site-admin'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import {
  LOANER_TERMS_AMOUNT_FIELDS,
  LOANER_TERMS_TEXT_FIELDS,
  loanerTermsForm,
  loanerTermsPayload,
  type LoanerTermsFormError,
} from './loaner-terms-form'
import { SettingsSubsectionHeading } from './SettingsSectionHeading'

/** Loan conditions of one company: adapt the sample text and approve it as a new version. */
export function LoanerTermsCard({ entity }: { entity: LegalEntityRecord }) {
  const { t } = useTranslation('settings')
  const terms = useLoanerTerms(entity.id)

  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-4 shadow-sm sm:p-6"
      aria-labelledby="loaner-terms-heading"
    >
      <div className="flex items-center gap-2">
        <SettingsSubsectionHeading id="loaner-terms-heading" title={t('legalEntities.loanerTerms.title')} />
        <InfoHint label={t('legalEntities.loanerTerms.infoLabel')}>{t('legalEntities.loanerTerms.info')}</InfoHint>
      </div>
      {terms.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('legalEntities.loanerTerms.loadFailed')}
        </p>
      ) : terms.data ? (
        <LoanerTermsEditor key={entity.id} entityId={entity.id} current={terms.data.current} />
      ) : null}
    </section>
  )
}

function LoanerTermsEditor({ entityId, current }: { entityId: string; current: LoanerTerms | null }) {
  const { t, i18n } = useTranslation('settings')
  const approve = useApproveLoanerTerms()
  const mayApprove = can(useAccess(), 'legal_entity.update')
  const [form, setForm] = useState(() => loanerTermsForm(current))
  const [error, setError] = useState<LoanerTermsFormError | null>(null)
  const language = current?.language ?? (i18n.language.startsWith('en') ? 'en' : 'de')

  const set = (change: Partial<typeof form>) => {
    setForm((previous) => ({ ...previous, ...change }))
    setError(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const result = loanerTermsPayload(form, entityId, language)
    if ('error' in result) {
      setError(result.error)
      return
    }
    try {
      await approve.mutateAsync(result.payload)
      toast.success(t('legalEntities.loanerTerms.saved'))
    } catch (failure) {
      toast.error(getErrorMessage(failure, t('legalEntities.loanerTerms.saveFailed')))
    }
  }

  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      <p className="text-sm text-muted-foreground">
        {current
          ? t('legalEntities.loanerTerms.approved', {
              version: current.version,
              date: formatDate(current.approvedAt),
            })
          : t('legalEntities.loanerTerms.none')}
      </p>
      <fieldset className="space-y-4" disabled={!mayApprove}>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="loaner-terms-body">{t('legalEntities.loanerTerms.body')}</Label>
            {mayApprove && !form.body ? (
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                data-action-exempt="ui-state"
                onClick={() => set({ body: t('legalEntities.loanerTerms.sample', { lng: language, interpolation: { escapeValue: false } }) })}
              >
                {t('legalEntities.loanerTerms.useSample')}
              </Button>
            ) : null}
          </div>
          <Textarea
            id="loaner-terms-body"
            rows={12}
            maxLength={10000}
            value={form.body}
            aria-required="true"
            aria-invalid={error === 'bodyRequired'}
            onChange={(event) => set({ body: event.target.value })}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {[...LOANER_TERMS_AMOUNT_FIELDS, ...LOANER_TERMS_TEXT_FIELDS].map((field) => (
            <div key={field} className="space-y-1">
              <Label htmlFor={`loaner-terms-${field}`}>{t(`legalEntities.loanerTerms.${field}`)}</Label>
              <Input
                id={`loaner-terms-${field}`}
                className="h-11"
                inputMode={field === 'freeKm' ? 'numeric' : LOANER_TERMS_TEXT_FIELDS.some((name) => name === field) ? 'text' : 'decimal'}
                value={form[field]}
                onChange={(event) => set({ [field]: event.target.value })}
              />
            </div>
          ))}
        </div>
        {(['vignette', 'casco'] as const).map((field) => (
          <label key={field} className="flex min-h-11 items-center gap-3 text-sm">
            <Checkbox checked={form[field]} onCheckedChange={(checked) => set({ [field]: checked === true })} />
            {t(`legalEntities.loanerTerms.${field}`)}
          </label>
        ))}
      </fieldset>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`legalEntities.loanerTerms.${error}`)}
        </p>
      ) : null}
      {mayApprove ? (
        <Button type="submit" className="min-h-11" disabled={approve.isPending}>
          {t('legalEntities.loanerTerms.approve')}
        </Button>
      ) : null}
    </form>
  )
}
