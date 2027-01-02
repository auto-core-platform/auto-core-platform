import { useEffect, useId, useRef, useState } from 'react'
import { useController, useFormContext, type Control } from 'react-hook-form'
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
import { formatNumberDraft, parseLocalizedNumber } from '@/lib/localized-number'
import { customNumberError } from './custom-number'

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

/** Typed value of one entry: empty text is no value; an unreadable number stays text and blocks the submit. */
function toTypedValue(def: CustomFieldDefinition, raw: string, language: string): unknown {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (def.type === 'NUMBER') {
    const parsed = parseLocalizedNumber(trimmed, language)
    return parsed.status === 'ok' ? parsed.value : trimmed
  }
  return trimmed
}

/** Keeps the surrounding form from submitting while a number is unreadable; focuses the first such field. */
function NumberSubmitGuard({ control, active }: { control: Control; active: CustomFieldDefinition[] }) {
  const { field } = useController({
    control,
    name: 'custom_fields',
    rules: {
      validate: (values: CustomFieldValues | undefined) =>
        !active.some((def) => def.type === 'NUMBER' && typeof values?.[def.key] === 'string'),
    },
  })
  const { ref } = field
  const anchor = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    ref({
      focus: () => anchor.current?.closest('fieldset')?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    })
  }, [ref])
  return <span ref={anchor} hidden />
}

function CreateNumberInput({
  id,
  def,
  raw,
  onRaw,
}: {
  id: string
  def: CustomFieldDefinition
  raw: unknown
  onRaw: (next: string) => void
}) {
  const { t, i18n } = useTranslation('common')
  const form = useFormContext()
  const [left, setLeft] = useState(false)
  const text = typeof raw === 'number' ? formatNumberDraft(raw, i18n.language) : String(raw ?? '')
  // While typing, "-" is not yet a number: speak up after leaving the field or trying to save.
  const tried = (form?.formState.submitCount ?? 0) > 0
  const error = left || tried ? customNumberError(text, def.label, i18n.language, t) : null
  return (
    <>
      <Input
        id={id}
        value={text}
        maxLength={500}
        inputMode="decimal"
        className="min-h-11"
        placeholder={t('customFields.placeholder')}
        aria-invalid={error !== null}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onRaw(event.target.value)}
        onBlur={() => setLeft(true)}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </>
  )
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

  if (def.type === 'NUMBER') {
    return (
      <div className="space-y-1.5">
        {label}
        <CreateNumberInput id={id} def={def} raw={raw} onRaw={onRaw} />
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
        placeholder={def.type === 'DATE' ? 'YYYY-MM-DD' : t('customFields.placeholder')}
        onChange={(event) => onRaw(event.target.value)}
      />
    </div>
  )
}

/** Typed payload of the raw entries: empty fields are left out, `undefined` when nothing is set. */
function toPayload(
  active: CustomFieldDefinition[],
  raw: CustomFieldValues,
  language: string,
): CustomFieldValues | undefined {
  const typed: CustomFieldValues = {}
  for (const d of active) {
    const current = raw[d.key]
    const out = typeof current === 'string' ? toTypedValue(d, current, language) : current
    if (out !== undefined) typed[d.key] = out
  }
  return Object.keys(typed).length > 0 ? typed : undefined
}

/** A field that can be filled in: archived and reserved ones are gone from the dialog. */
const isOpenField = (def: CustomFieldDefinition) => !def.archived && !def.reserved_key

/** CF15: an entry of a field that was archived meanwhile leaves the inputs and the form, the rest stays. */
function useDropGoneEntries(
  definitions: CustomFieldDefinition[] | undefined,
  raw: CustomFieldValues,
  replace: (next: CustomFieldValues, payload: CustomFieldValues | undefined) => void,
) {
  const { i18n } = useTranslation('common')
  useEffect(() => {
    if (!definitions) return
    const active = definitions.filter(isOpenField)
    const keys = new Set(active.map((def) => def.key))
    const kept = Object.entries(raw).filter(([key]) => keys.has(key))
    if (kept.length === Object.keys(raw).length) return
    const next = Object.fromEntries(kept)
    replace(next, toPayload(active, next, i18n.language))
  }, [definitions, raw, replace, i18n.language])
}

function CreateCustomFieldsContent({ entity, value, onChange }: SectionProps) {
  const { t, i18n } = useTranslation('common')
  const form = useFormContext()
  const { data: definitions } = useCustomFieldDefinitions(entity, { enabled: true })
  const [raw, setRaw] = useState<CustomFieldValues>(() => ({ ...value }))
  const [seen, setSeen] = useState(value)
  const active = (definitions ?? []).filter(isOpenField)
  useDropGoneEntries(definitions, raw, (next, payload) => {
    setRaw(next)
    onChange(payload)
  })

  // The form owns the values: when it changes them from outside (a refused create reopened with its draft),
  // the inputs follow; our own edits come back equal and are left alone.
  if (value !== seen) {
    setSeen(value)
    if (JSON.stringify(value ?? null) !== JSON.stringify(toPayload(active, raw, i18n.language) ?? null)) setRaw({ ...value })
  }
  if (active.length === 0) return null

  const update = (def: CustomFieldDefinition, next: unknown) => {
    const nextRaw = { ...raw }
    if (next === undefined || next === '') delete nextRaw[def.key]
    else nextRaw[def.key] = next
    setRaw(nextRaw)
    onChange(toPayload(active, nextRaw, i18n.language))
  }

  return (
    <fieldset
      className="space-y-3 border-t border-border pt-3"
      data-testid={`custom-fields-create-${entity.toLowerCase()}`}
    >
      <legend className="text-sm font-medium text-muted-foreground">{t('customFields.sectionTitle')}</legend>
      {form ? <NumberSubmitGuard control={form.control} active={active} /> : null}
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
