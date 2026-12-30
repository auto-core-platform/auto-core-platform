import * as React from 'react'
import { format } from 'date-fns'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSetTaxCase, useTaxCase, type SetTaxCase, type TaxCase, type TaxCaseTarget, type TaxCaseView } from '@/api/tax-case'
import { DateField } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { CardPlaceContext, cn } from '@/lib/utils'
import { isTaxFreeCase, needsProof, needsVies, toSetTaxCase } from './tax-case-state'

const CONTROL = cn(mobileNativeSelectClass, 'h-11 disabled:opacity-60')
const CHECK_ROW = 'flex min-h-11 items-center gap-2 text-sm'

/** The conditions the API reports; each has a text under `taxCase.missing`. */
type MissingCondition =
  | 'margin_scheme'
  | 'document_kind'
  | 'customer_not_company'
  | 'customer_uid'
  | 'customer_uid_not_other_eu'
  | 'seller_uid'
  | 'customer_country_not_other_eu'
  | 'customer_country_not_third'
  | 'new_vehicle'
  | 'vies_invalid'

type FieldsProps = { view: TaxCaseView; disabled: boolean; save: (patch: Partial<SetTaxCase>) => void }

function ViesFields({ view, disabled, save }: FieldsProps) {
  const { t } = useTranslation('sales')
  const dateId = React.useId()
  // A check counts only with result and date; an invalid one cannot be confirmed away.
  const unrecorded = view.viesResult !== 'INVALID' && !(view.viesResult && view.viesCheckedOn)
  return (
    <div className={cn('grid gap-2', React.useContext(CardPlaceContext) !== 'side' && 'sm:grid-cols-2')}>
      <label className="space-y-1 text-sm">
        <span>{t('taxCase.viesResult')}</span>
        <select
          className={cn(mobileNativeSelectClass, CONTROL)}
          disabled={disabled}
          value={view.viesResult ?? ''}
          onChange={(event) => save({ viesResult: (event.target.value || null) as SetTaxCase['viesResult'] })}
        >
          <option value="">{t('taxCase.viesNone')}</option>
          <option value="VALID">{t('taxCase.viesValid')}</option>
          <option value="INVALID">{t('taxCase.viesInvalid')}</option>
        </select>
      </label>
      {view.viesResult ? (
        <div className="space-y-1 text-sm">
          <label htmlFor={dateId}>{t('taxCase.viesDate')}</label>
          <DateField
            id={dateId}
            className="min-h-11"
            disabled={disabled}
            maxDate={format(new Date(), 'yyyy-MM-dd')}
            value={view.viesCheckedOn ?? ''}
            onChange={(viesCheckedOn) => save({ viesCheckedOn: viesCheckedOn || null })}
          />
        </div>
      ) : null}
      {unrecorded ? (
        <div className="space-y-1">
          <p role="status" className="text-sm text-destructive">{t('taxCase.viesWarning')}</p>
          <label className={CHECK_ROW}>
            <input
              type="checkbox"
              className="size-5"
              disabled={disabled}
              checked={view.viesMissingConfirmed}
              onChange={(event) => save({ viesMissingConfirmed: event.target.checked })}
            />
            {t('taxCase.viesConfirm')}
          </label>
        </div>
      ) : null}
    </div>
  )
}

function TaxCaseDetails({ view, disabled, save }: FieldsProps) {
  const { t } = useTranslation('sales')
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        {t('taxCase.zeroRate')}
        {view.sellerVatId && view.customerVatId ? ` ${t('taxCase.uids', { seller: view.sellerVatId, customer: view.customerVatId })}` : ''}
      </p>
      {needsVies(view.taxCase) ? <ViesFields view={view} disabled={disabled} save={save} /> : null}
      {needsProof(view.taxCase) ? (
        <div>
          <label className={CHECK_ROW}>
            <input
              type="checkbox"
              className="size-5"
              disabled={disabled}
              checked={view.proofPresent}
              onChange={(event) => save({ proofPresent: event.target.checked })}
            />
            {t('taxCase.proofPresent')}
          </label>
          {view.proofPresent ? null : <p className="text-sm text-muted-foreground">{t('taxCase.proofTask')}</p>}
        </div>
      ) : null}
    </div>
  )
}

function isOptionDisabled(option: TaxCaseView['options'][number], selected: TaxCase, taxFreeBlockedReason?: string) {
  if (option.taxCase === selected) return false
  return option.missing.length > 0 || Boolean(taxFreeBlockedReason && isTaxFreeCase(option.taxCase))
}

/** AUT-3330: Steuerfall of a draft. ACP proposes, a person picks; unmet conditions keep a case disabled. */
export function TaxCaseCard({
  target,
  version,
  disabled = false,
  relevant = true,
  taxFreeBlockedReason,
}: {
  target: TaxCaseTarget
  version?: string
  disabled?: boolean
  /** False for a customer who can only be billed as domestic (see `mayNeedTaxCase`). */
  relevant?: boolean
  /** Why no tax-free case can be saved right now; only the domestic case stays selectable. */
  taxFreeBlockedReason?: string
}) {
  const { t } = useTranslation('sales')
  React.useEffect(() => {
    void ensureNamespaceLoaded('sales')
  }, [])
  const { data: view } = useTaxCase(target, version, relevant)
  const { mutate, isPending } = useSetTaxCase(target)
  const selectId = React.useId()
  const blockedReasonId = React.useId()
  const isSide = React.useContext(CardPlaceContext) === 'side'
  if (!relevant || !view?.options) return null

  const save = (patch: Partial<SetTaxCase>) =>
    mutate(toSetTaxCase(view, patch), { onError: (error) => toast.error(getErrorMessage(error, t('taxCase.failed'))) })
  const label = (taxCase: TaxCase) => t(`taxCase.cases.${taxCase}`)
  const reason = (missing: string[]) => t(`taxCase.missing.${missing[0] as MissingCondition}`)
  const locked = disabled || isPending
  const blocked = view.options.filter((option) => option.missing.length > 0)
  const selectedMissing = view.options.find((option) => option.taxCase === view.taxCase)?.missing ?? []

  return (
    <section className={cn('space-y-2', isSide ? 'px-4 pt-3 pb-1.5' : 'rounded-lg border p-3 sm:p-4')} data-testid="tax-case-card">
      <div className="flex items-center gap-2">
        <label htmlFor={selectId} className={cn('text-sm', isSide ? 'font-semibold' : 'font-medium')}>{t('taxCase.title')}</label>
        <InfoHint label={t('taxCase.hintLabel')}>{t('taxCase.info')}</InfoHint>
      </div>
      <select id={selectId} aria-describedby={disabledReasonDescribedBy(blockedReasonId, taxFreeBlockedReason)} className={cn(mobileNativeSelectClass, CONTROL, 'px-2')} disabled={locked} value={view.taxCase} onChange={(event) => save({ taxCase: event.target.value as TaxCase })}>
        {view.options.map((option) => (
          <option key={option.taxCase} value={option.taxCase} disabled={isOptionDisabled(option, view.taxCase, taxFreeBlockedReason)}>
            {label(option.taxCase)}
          </option>
        ))}
      </select>
      <DisabledReason id={blockedReasonId} reason={taxFreeBlockedReason} />
      {view.suggestion !== view.taxCase && view.suggestion !== 'DOMESTIC' ? (
        <p className="text-sm font-medium">{t('taxCase.suggestion', { name: label(view.suggestion) })}</p>
      ) : null}
      {selectedMissing.length > 0 ? (
        <p role="alert" className="text-sm text-destructive">{t('taxCase.invalid', { reason: reason(selectedMissing) })}</p>
      ) : null}
      {blocked.length > 0 ? (
        <details className="text-sm text-muted-foreground">
          <summary className="flex min-h-11 cursor-pointer items-center">{t('taxCase.blocked', { count: blocked.length })}</summary>
          <ul className="list-disc pl-5">
            {blocked.map((option) => (
              <li key={option.taxCase}>{`${label(option.taxCase)}: ${reason(option.missing)}`}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {view.taxCase !== 'DOMESTIC' ? <TaxCaseDetails view={view} disabled={locked || Boolean(taxFreeBlockedReason)} save={save} /> : null}
    </section>
  )
}
