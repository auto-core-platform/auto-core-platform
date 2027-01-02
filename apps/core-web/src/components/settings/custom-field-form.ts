import type { CustomFieldDefinition, CustomFieldType } from '@/api/custom-fields'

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

/**
 * After a version conflict: what the user changed stays, everything untouched follows the stored definition, so
 * saving again does not undo the other person's change.
 */
export function rebaseDefinitionForm(current: DefinitionForm, base: DefinitionForm, latest: DefinitionForm): DefinitionForm {
  const entries = (Object.keys(current) as (keyof DefinitionForm)[]).map((field) => {
    const untouched = JSON.stringify(current[field]) === JSON.stringify(base[field])
    return [field, untouched ? latest[field] : current[field]]
  })
  return Object.fromEntries(entries) as DefinitionForm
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
