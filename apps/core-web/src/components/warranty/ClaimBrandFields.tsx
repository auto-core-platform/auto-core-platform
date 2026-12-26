import { useTranslation } from 'react-i18next'

import type { WarrantyClaim } from '@/api/types'
import type { WarrantyClaimFields, WarrantyFieldSetting } from '@/api/warranty-brands'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { warrantyClaimActionId } from '@/features/actions/warranty-claim-actions'
import type { WarrantyClaimActionButtonProps } from '@/features/workshop/warranty-claims/use-warranty-claim-actions'
import type { WarrantyClaimDraft } from '@/features/workshop/warranty-claims/warranty-claim-form'
import { formatEur } from '@/features/workshop/warranty-claims/warranty-claim-form'
import { ClaimFieldInput } from './ClaimFieldInput'
import { PortalCopyView } from './PortalCopyView'
import { useWarrantyFieldName } from './use-field-name'
import { WARRANTY_FIELD_KINDS, fieldNames } from './warranty-field-meta'

type ClaimBrandFieldsProps = {
  claim: WarrantyClaim
  brand: WarrantyClaimFields
  draft: WarrantyClaimDraft
  locked: boolean
  metadataLocked: boolean
  isBusy: boolean
  buttonProps: WarrantyClaimActionButtonProps
  onChange: (patch: Partial<WarrantyClaimDraft>) => void
}

const LINE_KEYS = {
  causingPart: 'causingPartLineItemId',
  mainLabour: 'mainLabourLineItemId',
} as const

function isLineKey(key: string): key is keyof typeof LINE_KEYS {
  return key in LINE_KEYS
}

/** AUT-4583: the fields this claim's brand asks for, what is missing, the shares and the way to the portal. */
export function ClaimBrandFields({
  claim,
  brand,
  draft,
  locked,
  metadataLocked,
  isBusy,
  buttonProps,
  onChange,
}: ClaimBrandFieldsProps) {
  const { t } = useTranslation('workshop')
  const fieldName = useWarrantyFieldName()
  const known = new Map(brand.values.map((entry) => [entry.key, entry.value]))
  const editable = brand.fields.filter(
    (field) => !['auto', 'photo'].includes(WARRANTY_FIELD_KINDS[field.key]),
  )

  const valueOf = (field: WarrantyFieldSetting) =>
    isLineKey(field.key) ? draft[LINE_KEYS[field.key]] : (draft.data[field.key] ?? '')

  const change = (field: WarrantyFieldSetting, value: string) => {
    if (isLineKey(field.key)) {
      onChange({ [LINE_KEYS[field.key]]: value })
      return
    }
    // Only fields the brand asks for are sent, so a changed setting leaves no stale value behind.
    const data = Object.fromEntries(
      editable
        .map((entry) => [entry.key, entry.key === field.key ? value : (draft.data[entry.key] ?? '')])
        .filter(([key, entry]) => entry !== '' && !isLineKey(key)),
    )
    onChange({ data })
  }

  const button = (actionId: string, label: string) => (
    <RegistryActionByIdButton
      {...buttonProps}
      actionId={warrantyClaimActionId(actionId, claim.id)}
      variant="outline"
      className="min-h-11"
      disabled={isBusy}
      label={label}
    />
  )

  return (
    <section aria-labelledby="warranty-brand-heading" className="space-y-4">
      <h3 id="warranty-brand-heading" className="text-base font-semibold">
        {t('warranty.brand.heading')}
      </h3>
      {brand.missing.length > 0 && (
        <p role="status" className="rounded-md border border-warning px-4 py-3 text-sm font-medium">
          {t('warranty.brand.missing', { fields: fieldNames(brand.missing, fieldName) })}
        </p>
      )}
      {brand.warnings.map((warning) => (
        <p key={warning.category} role="alert" className="text-sm text-warning">
          {t(`warranty.brand.warning.${warning.category}`, {
            amount: formatEur(warning.amount),
            limit: formatEur(warning.limit),
          })}
        </p>
      ))}
      {editable.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {editable.map((field) => (
            <ClaimFieldInput
              key={field.key}
              field={field}
              value={valueOf(field)}
              known={known.get(field.key) ?? ''}
              lines={claim.lines}
              disabled={locked}
              onChange={(value) => change(field, value)}
            />
          ))}
        </div>
      )}
      {(claim.status === 'SUBMITTED_EXTERNALLY' || claim.status === 'APPROVED') && (
        <div className="space-y-1.5 sm:max-w-xs">
          <Label htmlFor="warranty-approved-amount">{t('warranty.brand.approvedAmount')}</Label>
          <Input
            id="warranty-approved-amount"
            inputMode="decimal"
            className="min-h-11 tabular-nums"
            value={draft.approvedAmount}
            disabled={metadataLocked}
            onChange={(event) => onChange({ approvedAmount: event.target.value })}
          />
        </div>
      )}
      <PortalCopyView values={brand.values} />
      <div className="flex flex-wrap gap-2">
        {button(ENTITY_ACTION_IDS.warrantyClaimTransferFile, t('warranty.brand.downloadFile'))}
        {brand.answerFile && button(ENTITY_ACTION_IDS.warrantyClaimImportAnswer, t('warranty.brand.importAnswer'))}
      </div>
    </section>
  )
}
