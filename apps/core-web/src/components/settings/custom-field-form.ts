import type {
  CreateCustomFieldDefinitionPayload,
  CustomFieldDefinition,
  CustomFieldEntity,
  CustomFieldType,
  UpdateCustomFieldDefinitionPayload,
} from '@/api/custom-fields'
import type { PrintChoice } from './CustomFieldPrintQuestions'

export type DefinitionForm = {
  label: string
  key: string
  type: CustomFieldType
  optionsText: string
  purpose: string
  personalData: boolean
  searchable: boolean
  showAsColumn: boolean
  confirmNoArt9: boolean
  labelEn: string
  /** English label per option, keyed by the option text. */
  optionLabelsEn: Record<string, string>
  print: boolean
}

const NEW_FORM: DefinitionForm = {
  label: '',
  key: '',
  type: 'TEXT',
  optionsText: '',
  purpose: '',
  personalData: true,
  searchable: false,
  showAsColumn: false,
  confirmNoArt9: false,
  labelEn: '',
  optionLabelsEn: {},
  print: false,
}

export function toDefinitionForm(definition: CustomFieldDefinition | null): DefinitionForm {
  if (!definition) return NEW_FORM
  return {
    ...NEW_FORM,
    label: definition.label,
    type: definition.type,
    optionsText: (definition.options ?? []).join('\n'),
    purpose: definition.purpose,
    personalData: definition.personal_data,
    searchable: definition.searchable,
    showAsColumn: definition.show_as_column,
    labelEn: definition.label_en ?? '',
    optionLabelsEn: definition.option_labels_en ?? {},
    print: definition.print_on_invoice,
  }
}

const sameText = (left: string | undefined, right: string | undefined) => (left ?? '').trim() === (right ?? '').trim()

/** Per option: a label the user changed stays, every other one follows the stored definition. */
function rebaseOptionLabels(
  current: Record<string, string>,
  base: Record<string, string>,
  latest: Record<string, string>,
): Record<string, string> {
  const options = new Set([...Object.keys(current), ...Object.keys(latest)])
  return Object.fromEntries(
    [...options].flatMap((option) => {
      const label = sameText(current[option], base[option]) ? latest[option] : current[option]
      return label === undefined ? [] : [[option, label]]
    }),
  )
}

/** Whether the options of `base` that are still listed stand in the same order as before. */
function keepsOrder(list: string[], base: string[]): boolean {
  const survivors = list.filter((option) => base.includes(option))
  const before = base.filter((option) => list.includes(option))
  return survivors.every((option, index) => option === before[index])
}

/**
 * The user's option list without what the other person removed, plus what that person added. Where only the
 * other person reordered, their order wins.
 */
function rebaseOptionsText(current: string, base: string, latest: string): string {
  const [mine, before, theirs] = [current, base, latest].map(parseOptions)
  if (mine.join('\n') === before.join('\n')) return latest
  const kept = mine.filter((option) => theirs.includes(option) || !before.includes(option))
  const added = theirs.filter((option) => !before.includes(option) && !mine.includes(option))
  if (keepsOrder(theirs, before) || !keepsOrder(mine, before)) return [...kept, ...added].join('\n')
  const remaining = theirs.filter((option) => !before.includes(option) || mine.includes(option))
  const own = mine.filter((option) => !before.includes(option) && !theirs.includes(option))
  return [...remaining, ...own].join('\n')
}

/**
 * After a version conflict: what the user changed stays, everything untouched follows the stored definition, so
 * saving again does not undo the other person's change.
 */
export function rebaseDefinitionForm(current: DefinitionForm, base: DefinitionForm, latest: DefinitionForm): DefinitionForm {
  const entries = (Object.keys(current) as (keyof DefinitionForm)[]).map((field) => {
    const untouched = JSON.stringify(current[field]) === JSON.stringify(base[field])
    return [field, untouched ? latest[field] : current[field]]
  })
  const merged = Object.fromEntries(entries) as DefinitionForm
  return {
    ...merged,
    optionsText: rebaseOptionsText(current.optionsText, base.optionsText, latest.optionsText),
    optionLabelsEn: rebaseOptionLabels(current.optionLabelsEn, base.optionLabelsEn, latest.optionLabelsEn),
  }
}

export function parseOptions(optionsText: string): string[] {
  return optionsText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

/** The English labels of the listed options that have one. */
export function englishOptionLabels(form: DefinitionForm): Record<string, string> {
  return Object.fromEntries(
    parseOptions(form.optionsText).flatMap((option) => {
      const label = form.optionLabelsEn[option]?.trim()
      return label ? [[option, label]] : []
    }),
  )
}

export const canSearchType = (type: CustomFieldType) => type === 'TEXT' || type === 'SELECT'

/** Lists and search for order fields are not part of the product yet. */
export const hasListDisplay = (entity: CustomFieldEntity) => entity !== 'WORKSHOP_ORDER'

/** AUT-2191: only TEXT and SELECT values can be searched. */
const displayFlags = (entity: CustomFieldEntity, type: CustomFieldType, form: DefinitionForm) => ({
  searchable: hasListDisplay(entity) && canSearchType(type) && form.searchable,
  show_as_column: hasListDisplay(entity) && form.showAsColumn,
})

/** What both saves send. */
const commonPayload = (entity: CustomFieldEntity, type: CustomFieldType, form: DefinitionForm) => ({
  label: form.label.trim(),
  purpose: form.purpose.trim(),
  personal_data: form.personalData,
  ...displayFlags(entity, type, form),
  ...(form.confirmNoArt9 ? { confirmNoArt9: true } : {}),
})

export function toUpdatePayload(
  entity: CustomFieldEntity,
  type: CustomFieldType,
  form: DefinitionForm,
  printChoice: PrintChoice | null,
): Omit<UpdateCustomFieldDefinitionPayload, 'version'> {
  return {
    ...commonPayload(entity, type, form),
    label_en: form.labelEn.trim() || null,
    print_on_invoice: form.print,
    ...(type === 'SELECT' ? { option_labels_en: englishOptionLabels(form) } : {}),
    ...(printChoice ? { print_existing_values: printChoice } : {}),
  }
}

export function toCreatePayload(entity: CustomFieldEntity, form: DefinitionForm): CreateCustomFieldDefinitionPayload {
  const englishOptions = form.type === 'SELECT' ? englishOptionLabels(form) : {}
  return {
    ...commonPayload(entity, form.type, form),
    entity,
    type: form.type,
    retention_class: 'PARENT_OBJECT',
    ...(form.labelEn.trim() ? { label_en: form.labelEn.trim() } : {}),
    ...(form.print ? { print_on_invoice: true } : {}),
    ...(form.key.trim() ? { key: form.key.trim() } : {}),
    ...(form.type === 'SELECT' ? { options: parseOptions(form.optionsText) } : {}),
    ...(Object.keys(englishOptions).length > 0 ? { option_labels_en: englishOptions } : {}),
  }
}
