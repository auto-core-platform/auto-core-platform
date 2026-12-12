import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import {
  useCustomFieldDefinitions,
  type CustomFieldDefinition,
  type CustomFieldEntity,
} from '@/api/custom-fields'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export type CustomFieldValues = Record<string, unknown>

type SectionProps = {
  entity: CustomFieldEntity
  /** Edit mode: the detail view saves custom fields, so nothing is shown. */
  disabled?: boolean
  /** Values a refused create started with. */
  value?: CustomFieldValues
  /** Receives the typed values; empty fields are left out. */
  onChange: (value: CustomFieldValues | undefined) => void
}

const CLEAR_SELECT_VALUE = '__clear__'

/** Typed value of one entry: empty text is no value, numbers are parsed like in the detail view. */
function toTypedValue(def: CustomFieldDefinition, raw: string): unknown {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (def.type === 'NUMBER') {
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : trimmed
  }
  return trimmed
}

function CreateField({
  def,
  raw,
  onRaw,
}: {
  def: CustomFieldDefinition
  raw: unknown
  onRaw: (next: unknown) => void
}) {
  const { t } = useTranslation('common')
  const id = useId()
  const label = (
    <label htmlFor={id} className="text-sm font-medium" title={def.purpose}>
      {def.label}
    </label>
  )

  if (def.type === 'BOOLEAN') {
    return (
      <div className="flex min-h-11 items-center gap-2">
        <Checkbox id={id} checked={raw === true} onCheckedChange={(next) => onRaw(next === true)} />
        {label}
      </div>
    )
  }

  if (def.type === 'SELECT') {
    return (
      <div className="space-y-1.5">
        {label}
        <Select
          value={typeof raw === 'string' ? raw : CLEAR_SELECT_VALUE}
          onValueChange={(next) => onRaw(next === CLEAR_SELECT_VALUE ? undefined : next)}
        >
          <SelectTrigger id={id} aria-label={def.label} className="min-h-11">
            <SelectValue placeholder={t('customFields.selectPlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CLEAR_SELECT_VALUE}>{t('customFields.clearOption')}</SelectItem>
            {(def.options ?? []).map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      {label}
      <Input
        id={id}
        value={raw === undefined || raw === null ? '' : String(raw)}
        maxLength={500}
        inputMode={def.type === 'NUMBER' ? 'decimal' : undefined}
        placeholder={def.type === 'DATE' ? 'YYYY-MM-DD' : t('customFields.placeholder')}
        onChange={(event) => onRaw(event.target.value)}
      />
    </div>
  )
}

/** Typed payload of the raw entries: empty fields are left out, `undefined` when nothing is set. */
function toPayload(active: CustomFieldDefinition[], raw: CustomFieldValues): CustomFieldValues | undefined {
  const typed: CustomFieldValues = {}
  for (const d of active) {
    const current = raw[d.key]
    const out = typeof current === 'string' ? toTypedValue(d, current) : current
    if (out !== undefined) typed[d.key] = out
  }
  return Object.keys(typed).length > 0 ? typed : undefined
}

function CreateCustomFieldsContent({ entity, value, onChange }: SectionProps) {
  const { t } = useTranslation('common')
  const { data: definitions = [] } = useCustomFieldDefinitions(entity, { enabled: true })
  const [raw, setRaw] = useState<CustomFieldValues>(() => ({ ...value }))
  const [seen, setSeen] = useState(value)
  const active = definitions.filter((def) => !def.archived)

  // The form owns the values: when it changes them from outside (a refused create reopened with its draft),
  // the inputs follow; our own edits come back equal and are left alone.
  if (value !== seen) {
    setSeen(value)
    if (JSON.stringify(value ?? null) !== JSON.stringify(toPayload(active, raw) ?? null)) setRaw({ ...value })
  }
  if (active.length === 0) return null

  const update = (def: CustomFieldDefinition, next: unknown) => {
    const nextRaw = { ...raw }
    if (next === undefined || next === '') delete nextRaw[def.key]
    else nextRaw[def.key] = next
    setRaw(nextRaw)
    onChange(toPayload(active, nextRaw))
  }

  return (
    <fieldset
      className="space-y-3 border-t border-border pt-3"
      data-testid={`custom-fields-create-${entity.toLowerCase()}`}
    >
      <legend className="text-sm font-medium text-muted-foreground">{t('customFields.sectionTitle')}</legend>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {active.map((def) => (
          <CreateField key={def.id} def={def} raw={raw[def.key]} onRaw={(next) => update(def, next)} />
        ))}
      </div>
    </fieldset>
  )
}

/** "Eigene Felder" inside a create dialog, so the values are saved with the new record (flag off: nothing shown). */
export function CreateCustomFieldsSection(props: SectionProps) {
  const { data: session } = useAuthSession()
  if (props.disabled || !session?.customFieldsEnabled) return null
  return <CreateCustomFieldsContent {...props} />
}
