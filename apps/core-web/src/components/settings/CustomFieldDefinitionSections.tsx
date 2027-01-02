import type * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import type { CustomFieldEntity, CustomFieldType } from '@/api/custom-fields'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import type { DefinitionForm } from './custom-field-form'
import { CustomFieldKeyField } from './CustomFieldKeyField'

const FIELD_TYPES: readonly CustomFieldType[] = ['TEXT', 'NUMBER', 'DATE', 'SELECT', 'BOOLEAN']

const PERSONAL_REVIEW_HINTS = {
  CUSTOMER: 'settings:customFields.dialog.customerPersonalReviewHint',
  VEHICLE: 'settings:customFields.dialog.vehiclePersonalReviewHint',
  WORKSHOP_ORDER: 'settings:customFields.dialog.workshopOrderPersonalReviewHint',
} as const

type Change = (next: Partial<DefinitionForm>) => void

/** Type and key are chosen once, when the field is created. */
export function CustomFieldTypeAndKey({
  form,
  keyError,
  onChange,
  onKeyChange,
}: {
  form: DefinitionForm
  keyError: string | null
  onChange: Change
  onKeyChange: () => void
}) {
  const { t } = useTranslation('settings')
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="cf-type">{t('customFields.dialog.type')}</Label>
        <Select value={form.type} onValueChange={(v) => onChange({ type: v as CustomFieldType })}>
          <SelectTrigger id="cf-type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FIELD_TYPES.map((ft) => (
              <SelectItem key={ft} value={ft}>
                {t(`customFields.types.${ft}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <CustomFieldKeyField
        value={form.key}
        onChange={(value) => {
          onChange({ key: value })
          onKeyChange()
        }}
        error={keyError}
      />
    </>
  )
}

export function CustomFieldPersonalData({
  entity,
  checked,
  onChange,
}: {
  entity: CustomFieldEntity
  checked: boolean
  onChange: Change
}) {
  const { t } = useTranslation(['settings', 'common'])
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Checkbox
          id="cf-personal-data"
          checked={checked}
          onCheckedChange={(next) => onChange({ personalData: next === true })}
        />
        <Label htmlFor="cf-personal-data" className="font-normal">
          {t('settings:customFields.dialog.personalData')}
        </Label>
      </div>
      {!checked && (
        <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-muted/50 p-2.5 text-xs text-foreground">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning mt-0.5" />
          <span>{t(PERSONAL_REVIEW_HINTS[entity])}</span>
        </div>
      )}
    </div>
  )
}

export function CustomFieldListDisplay({
  form,
  searchableAllowed,
  onChange,
}: {
  form: DefinitionForm
  searchableAllowed: boolean
  onChange: Change
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <span className="text-sm font-medium">{t('customFields.dialog.display')}</span>
        <InfoHint label={t('customFields.dialog.displayInfoAria')}>
          {t('customFields.dialog.displayHint')}
        </InfoHint>
      </div>
      {searchableAllowed && (
        <div className="flex items-center gap-2 max-sm:min-h-11">
          <Checkbox
            id="cf-searchable"
            checked={form.searchable}
            onCheckedChange={(checked) => onChange({ searchable: checked === true })}
          />
          <Label htmlFor="cf-searchable" className="font-normal">
            {t('customFields.dialog.searchable')}
          </Label>
        </div>
      )}
      <div className="flex items-center gap-2 max-sm:min-h-11">
        <Checkbox
          id="cf-show-as-column"
          checked={form.showAsColumn}
          onCheckedChange={(checked) => onChange({ showAsColumn: checked === true })}
        />
        <Label htmlFor="cf-show-as-column" className="font-normal">
          {t('customFields.dialog.showAsColumn')}
        </Label>
      </div>
    </div>
  )
}

export function CustomFieldArt9Confirm({ checked, onChange }: { checked: boolean; onChange: Change }) {
  const { t } = useTranslation('settings')
  return (
    <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-muted/50 p-3">
      <Checkbox
        id="cf-art9-confirm"
        checked={checked}
        onCheckedChange={(next) => onChange({ confirmNoArt9: next === true })}
      />
      <Label htmlFor="cf-art9-confirm" className="text-xs font-normal leading-snug">
        {t('customFields.dialog.art9Confirm')}
      </Label>
    </div>
  )
}

export function CustomFieldOptions({
  value,
  onChange,
  children,
}: {
  value: string
  onChange: Change
  /** The question about options that records still hold. */
  children: React.ReactNode
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-1.5">
      <Label htmlFor="cf-options">{t('customFields.dialog.options')}</Label>
      <Textarea
        id="cf-options"
        className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        value={value}
        onChange={(e) => onChange({ optionsText: e.target.value })}
        rows={4}
        placeholder={t('customFields.dialog.optionsPlaceholder')}
      />
      {children}
    </div>
  )
}
