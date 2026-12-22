import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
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

const CLEAR_SELECT_VALUE = '__clear__'

type CustomFieldsSectionProps = {
  entity: CustomFieldEntity
  values?: Record<string, unknown> | null
  onSaveField: (key: string, value: string | number | boolean | null) => Promise<unknown>
}

/** AUT-3531: a stored value whose option was removed stays visible, but cannot be picked again. */
function retiredValue(def: CustomFieldDefinition, rawValue: unknown): string | null {
  if (typeof rawValue !== 'string' || rawValue === '') return null
  return (def.options ?? []).includes(rawValue) ? null : rawValue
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
    const retired = retiredValue(def, rawValue)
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
            {retired !== null && (
              <SelectItem value={retired} disabled>
                {t('customFields.retiredOption', { value: retired })}
              </SelectItem>
            )}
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

  const displayValue =
    rawValue === undefined || rawValue === null ? '' : String(rawValue)

  return (
    <div>
      <div className="text-xs text-muted-foreground mb-1" title={def.purpose}>
        {def.label}
      </div>
      <InlineEdit
        value={displayValue}
        maxLength={500}
        placeholder={t('customFields.placeholder')}
        emptyText={t('customFields.emptyValue')}
        ariaLabel={def.label}
        onSave={async (nextText) => {
          const trimmed = nextText.trim()
          if (!trimmed) {
            await saveWithToast(null)
            return
          }
          if (def.type === 'NUMBER') {
            const parsed = Number(trimmed)
            await saveWithToast(Number.isFinite(parsed) ? parsed : (trimmed as unknown as number))
            return
          }
          await saveWithToast(trimmed)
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
