import { useTranslation } from 'react-i18next'

import type { WarrantyClaim, WarrantyClaimType } from '@/api/types'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { differenceBearerOptions, type DifferenceBearer } from './claim-billing'
import {
  draftPromisedAmountIssue,
  formatEur,
  parseClaimedAmount,
  type PromisedAmountIssue,
  type WarrantyClaimDraft,
} from './warranty-claim-form'

/** The text for a refused promised amount, or undefined. */
export function usePromisedAmountMessage() {
  const { t } = useTranslation('workshop')
  return (issue: PromisedAmountIssue | null, claimed: string | null): string | undefined => {
    if (!issue) return undefined
    return t(`warranty.difference.issue.${issue}`, { amount: formatEur(claimed) })
  }
}

type DifferenceBearerFieldProps = {
  id: string
  type: WarrantyClaimType
  value: DifferenceBearer | ''
  disabled?: boolean
  onChange: (bearer: DifferenceBearer) => void
}

/** AUT-4229: who pays what the manufacturer does not. Nothing is preselected. */
export function DifferenceBearerField({ id, type, value, disabled, onChange }: DifferenceBearerFieldProps) {
  const { t } = useTranslation('workshop')
  return (
    <fieldset className="space-y-1.5" disabled={disabled}>
      <legend className="text-sm font-medium leading-none">{t('warranty.difference.bearerLabel')}</legend>
      <div className="flex flex-wrap gap-2">
        {differenceBearerOptions(type).map((option) => (
          <label
            key={option}
            className="flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm has-[:checked]:border-primary has-[:disabled]:opacity-60"
          >
            <input type="radio" name={id} value={option} checked={value === option} onChange={() => onChange(option)} />
            {t(`warranty.difference.bearer.${option}`)}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

type ClaimPromisedAmountProps = {
  claim: WarrantyClaim
  draft: WarrantyClaimDraft
  /** A brand with claim fields takes the amount already before the decision. */
  forBrand: boolean
  disabled: boolean
  onChange: (patch: Partial<WarrantyClaimDraft>) => void
}

/** The promised amount in the editor, with the bearer while it leaves a difference. */
export function ClaimPromisedAmount({ claim, draft, forBrand, disabled, onChange }: ClaimPromisedAmountProps) {
  const { t } = useTranslation('workshop')
  const message = usePromisedAmountMessage()
  const approved = claim.status === 'APPROVED'
  if (!approved && !(forBrand && claim.status === 'SUBMITTED_EXTERNALLY')) return null

  const error = message(draftPromisedAmountIssue(claim, draft.approvedAmount), claim.claimedAmountNet)
  const amount = parseClaimedAmount(draft.approvedAmount).value
  const partly = approved && !error && amount !== null && amount < Number(claim.claimedAmountNet)
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="warranty-approved-amount">{t('warranty.difference.promisedLabel')}</Label>
        <Input
          id="warranty-approved-amount"
          inputMode="decimal"
          className="min-h-11 tabular-nums"
          value={draft.approvedAmount}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'warranty-approved-amount-error' : undefined}
          onChange={(event) => onChange({ approvedAmount: event.target.value })}
        />
        {error && (
          <p id="warranty-approved-amount-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      {partly && (
        <DifferenceBearerField
          id="warranty-claim-bearer"
          type={claim.type}
          value={draft.differenceBearer}
          disabled={disabled}
          onChange={(differenceBearer) => onChange({ differenceBearer })}
        />
      )}
    </div>
  )
}
