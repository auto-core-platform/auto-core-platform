import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import {
  useCustomFieldDefinitions,
  type CustomFieldDefinition,
  type CustomFieldEntity,
} from '@/api/custom-fields'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField } from '@/components/ui/date-field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumberDisplay, formatNumberDraft, parseLocalizedNumber } from '@/lib/localized-number'
import { customNumberError } from './custom-number'

const CLEAR_SELECT_VALUE = '__clear__'

type CustomFieldsSectionProps = {
  entity: CustomFieldEntity
  values?: Record<string, unknown> | null
  onSaveField: (key: string, value: string | number | boolean | null) => Promise<unknown>
}

/** AUT-3531: a stored value whose option was removed stays visible, but cannot be picked again. */
function RetiredOption({ def, rawValue }: { def: CustomFieldDefinition; rawValue: unknown }) {
  const { t } = useTranslation('common')
  if (typeof rawValue !== 'string' || rawValue === '') return null
  if ((def.options ?? []).includes(rawValue)) return null
  return (
    <SelectItem value={rawValue} disabled>
      {t('customFields.retiredOption', { value: rawValue })}
    </SelectItem>
  )
}

function CustomFieldRow({
  def,
  rawValue,
  onSaveField,
}: {
  def: CustomFieldDefinition
  rawValue: unknown
  onSaveField: (key: string, value: string | number | boolean | null) => Promise<unknown>
}) {
  const { t } = useTranslation('common')

  const saveWithToast = async (next: string | number | boolean | null) => {
    try {
      await onSaveField(def.key, next)
      toast.success(t('customFields.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('customFields.saveFailed')))
      throw error
    }
  }

  if (def.type === 'BOOLEAN') {
    const checked = rawValue === true
    return (
      <div className="flex items-center justify-between gap-2 py-1">
        <span className="text-xs text-muted-foreground" title={def.purpose}>
          {def.label}
        </span>
        <Checkbox
          aria-label={def.label}
          checked={checked}
          onCheckedChange={(next) => {
            void saveWithToast(next === true).catch(() => undefined)
          }}
        />
      </div>
    )
  }

  if (def.type === 'SELECT') {
    const current = typeof rawValue === 'string' ? rawValue : CLEAR_SELECT_VALUE
    return (
      <div>
        <div className="text-xs text-muted-foreground mb-1" title={def.purpose}>
          {def.label}
        </div>
        <Select
          value={current}
          onValueChange={(next) => {
            const payload = next === CLEAR_SELECT_VALUE ? null : next
            void saveWithToast(payload).catch(() => undefined)
          }}
        >
          <SelectTrigger aria-label={def.label} className="h-8 text-sm">
            <SelectValue placeholder={t('customFields.selectPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CLEAR_SELECT_VALUE}>
              {t('customFields.clearOption')}
            </SelectItem>
            {(def.options ?? []).map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
            <RetiredOption def={def} rawValue={rawValue} />
          </SelectContent>
        </Select>
      </div>
    )
  }

  if (def.type === 'DATE') {
    const iso = typeof rawValue === 'string' ? rawValue.slice(0, 10) : ''
    return (
      <div>
        <div className="text-xs text-muted-foreground mb-1" title={def.purpose}>
          {def.label}
        </div>
        {/* DateField only reports complete, valid dates (or empty), so an invalid draft is never saved. */}
        <DateField
          value={iso}
          aria-label={def.label}
          onChange={(next) => {
            if (next === iso) return
            void saveWithToast(next === '' ? null : next).catch(() => undefined)
          }}
        />
      </div>
    )
  }

  if (def.type === 'NUMBER') {
    return <CustomNumberRow def={def} rawValue={rawValue} onSave={saveWithToast} />
  }

  return (
    <div>
      <div className="text-xs text-muted-foreground mb-1" title={def.purpose}>
        {def.label}
      </div>
      <InlineEdit
        value={rawValue === undefined || rawValue === null ? '' : String(rawValue)}
        maxLength={500}
        placeholder={t('customFields.placeholder')}
        emptyText={t('customFields.emptyValue')}
        ariaLabel={def.label}
        onSave={async (nextText) => {
          await saveWithToast(nextText.trim() || null)
        }}
      />
    </div>
  )
}

/** Shows the stored number in the UI language and saves only text that reads as exactly one number. */
function CustomNumberRow({
  def,
  rawValue,
  onSave,
}: {
  def: CustomFieldDefinition
  rawValue: unknown
  onSave: (next: number | null) => Promise<void>
}) {
  const { t, i18n } = useTranslation('common')
  const language = i18n.language
  const isNumber = typeof rawValue === 'number'
  const schema = z.string().superRefine((text, context) => {
    const message = customNumberError(text, def.label, language, t)
    if (message) context.addIssue({ code: 'custom', message })
  })

  return (
    <div>
      <div className="text-xs text-muted-foreground mb-1" title={def.purpose}>
        {def.label}
      </div>
      <InlineEdit
        value={isNumber ? formatNumberDraft(rawValue, language) : String(rawValue ?? '')}
        formatDisplay={isNumber ? () => formatNumberDisplay(rawValue, language) : undefined}
        schema={schema}
        maxLength={500}
        placeholder={t('customFields.placeholder')}
        emptyText={t('customFields.emptyValue')}
        ariaLabel={def.label}
        onSave={async (nextText) => {
          if (!nextText.trim()) return onSave(null)
          // Only an emptied field clears the value; an unreadable or ambiguous one saves nothing.
          const parsed = parseLocalizedNumber(nextText, language)
          if (parsed.status === 'ok') await onSave(parsed.value)
        }}
      />
    </div>
  )
}

function CustomFieldsSectionContent({
  entity,
  values,
  onSaveField,
}: CustomFieldsSectionProps) {
  const { t } = useTranslation('common')
  const { data: definitions = [] } = useCustomFieldDefinitions(entity, {
    enabled: true,
  })
  const activeDefinitions = definitions.filter((def) => !def.archived)

  if (activeDefinitions.length === 0) {
    return null
  }

  return (
    <div className="pt-3 border-t border-border space-y-2.5" data-testid={`custom-fields-section-${entity.toLowerCase()}`}>
      <div className="text-xs font-medium text-muted-foreground">
        {t('customFields.sectionTitle')}
      </div>
      <div className="space-y-2">
        {activeDefinitions.map((def) => (
          <CustomFieldRow
            key={def.id}
            def={def}
            rawValue={values?.[def.key]}
            onSaveField={onSaveField}
          />
        ))}
      </div>
    </div>
  )
}

export function CustomFieldsSection({
  entity,
  values,
  onSaveField,
}: CustomFieldsSectionProps) {
  const { data: session } = useAuthSession()
  const allowed = can(useAccess(), 'custom_field.definition.read')
  if (!session?.customFieldsEnabled || !allowed) {
    return null
  }

  return (
    <CustomFieldsSectionContent
      entity={entity}
      values={values}
      onSaveField={onSaveField}
    />
  )
}
