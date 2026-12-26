import { RzlDraftFormatNotice } from '@/components/settings/rzl-draft-format-notice'
import { useTranslation } from 'react-i18next'
import type { AccountingProfileRecord } from '@/api/site-admin'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import type { ProfileFieldErrors } from '../accounting-profile-field-validation'
import { ProfileInput } from '../accounting-profile-input'
import { type ProfileFormState, RZL_STEUERCODE_SUGGESTIONS, TAX_CASE_STEUERCODE_KEYS } from './accounting-profile-state'
import { formatRzlExportMissingField } from './missing-field-labels'

export function RzlExportSettings({
  form,
  profile,
  errors: fieldErrors,
  updateForm,
}: {
  form: ProfileFormState
  profile: AccountingProfileRecord
  errors: ProfileFieldErrors
  updateForm: (updater: (current: ProfileFormState) => ProfileFormState) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-md border border-border p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">{t('legalEntities.profile.rzl.title')}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-auto min-h-11 w-full whitespace-normal sm:w-auto"
            onClick={() =>
              updateForm((current) => ({
                ...current,
                rzlSteuercodeVat20: RZL_STEUERCODE_SUGGESTIONS.vat20,
                rzlSteuercodeVat13: RZL_STEUERCODE_SUGGESTIONS.vat13,
                rzlSteuercodeVat10: RZL_STEUERCODE_SUGGESTIONS.vat10,
              }))
            }
          >
            {t('legalEntities.profile.rzl.useSuggested')}
          </Button>
        </div>
        <RzlDraftFormatNotice />
        <div className="grid gap-4 md:grid-cols-4">
          <div className="grid gap-2">
            <Label htmlFor="profile-rzl-firm-number">{t('legalEntities.profile.rzl.firmNumber')}</Label>
            <ProfileInput
              errors={fieldErrors}
              id="profile-rzl-firm-number"
              maxLength={32}
              value={form.rzlFirmNumber}
              onChange={(event) =>
                updateForm((current) => ({ ...current, rzlFirmNumber: event.target.value }))
              }
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="profile-rzl-steuercode-20">{t('legalEntities.profile.rzl.steuercode20')}</Label>
            <ProfileInput
              errors={fieldErrors}
              id="profile-rzl-steuercode-20"
              inputMode="numeric"
              maxLength={4}
              value={form.rzlSteuercodeVat20}
              onChange={(event) =>
                updateForm((current) => ({ ...current, rzlSteuercodeVat20: event.target.value }))
              }
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="profile-rzl-steuercode-13">{t('legalEntities.profile.rzl.steuercode13')}</Label>
            <ProfileInput
              errors={fieldErrors}
              id="profile-rzl-steuercode-13"
              inputMode="numeric"
              maxLength={4}
              value={form.rzlSteuercodeVat13}
              onChange={(event) =>
                updateForm((current) => ({ ...current, rzlSteuercodeVat13: event.target.value }))
              }
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="profile-rzl-steuercode-10">{t('legalEntities.profile.rzl.steuercode10')}</Label>
            <ProfileInput
              errors={fieldErrors}
              id="profile-rzl-steuercode-10"
              inputMode="numeric"
              maxLength={4}
              value={form.rzlSteuercodeVat10}
              onChange={(event) =>
                updateForm((current) => ({ ...current, rzlSteuercodeVat10: event.target.value }))
              }
            />
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-4">
          {TAX_CASE_STEUERCODE_KEYS.map((key) => (
            <div key={key} className="grid gap-2">
              <Label htmlFor={`profile-rzl-steuercode-${key}`}>{t(`legalEntities.profile.rzl.taxCaseSteuercodes.${key}`)}</Label>
              <ProfileInput
                errors={fieldErrors}
                id={`profile-rzl-steuercode-${key}`}
                inputMode="numeric"
                maxLength={4}
                value={form.rzlTaxCaseSteuercodes[key] ?? ''}
                onChange={(event) =>
                  updateForm((current) => ({
                    ...current,
                    rzlTaxCaseSteuercodes: { ...current.rzlTaxCaseSteuercodes, [key]: event.target.value },
                  }))
                }
              />
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between rounded-md border border-border p-4">
        <div>
          <p className="text-sm font-medium text-foreground">{t('legalEntities.profile.rzl.enabledTitle')}</p>
          {profile.serializer_released ? null : (
            <p className="text-sm text-muted-foreground">{t('legalEntities.profile.rzl.notReleased')}</p>
          )}
        </div>
        <Checkbox
          checked={form.isEnabled}
          disabled={!profile.serializer_released && !form.isEnabled}
          onCheckedChange={(checked) =>
            updateForm((current) => ({ ...current, isEnabled: checked === true }))
          }
        />
      </div>
      {profile.export_missing_fields.length > 0 ? (
        <p className="text-sm text-warning">
          {t('legalEntities.profile.exportMissingLine', {
            fields: profile.export_missing_fields
              .map((field) => formatRzlExportMissingField(field, t))
              .join(', '),
          })}
        </p>
      ) : null}
    </div>
  )
}
