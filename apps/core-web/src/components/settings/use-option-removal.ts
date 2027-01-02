import * as React from 'react'
import {
  fetchCustomFieldUsage,
  useUpdateCustomFieldDefinition,
  type CustomFieldDefinition,
  type CustomFieldOptionReplacement,
  type UpdateCustomFieldDefinitionPayload,
} from '@/api/custom-fields'

export type UsedOption = { value: string; count: number }

type Question = { signature: string; used: UsedOption[] }

/**
 * Update of a definition. AUT-3531: before SELECT options in use are removed, the admin sees how many
 * records hold them.
 */
export function useDefinitionUpdate() {
  const mutation = useUpdateCustomFieldDefinition()
  const [question, setQuestion] = React.useState<Question | null>(null)
  const [targets, setTargets] = React.useState<Record<string, string>>({})
  const [checking, setChecking] = React.useState(false)
  /** The version this dialog last wrote; a save retried after a failed batch builds on it. */
  const written = React.useRef<number>(0)

  const reset = React.useCallback(() => {
    written.current = 0
    setQuestion(null)
    setTargets({})
  }, [])

  /** After a reload the next save is based on the version just read. */
  const rebase = React.useCallback((version: number) => {
    written.current = version
    setQuestion(null)
    setTargets({})
  }, [])

  /** The question shown for exactly these options; editing the list again withdraws it. */
  const questionFor = (nextOptions: string[]) =>
    question?.signature === JSON.stringify(nextOptions) ? question.used : null

  const confirm = async (
    definition: CustomFieldDefinition,
    nextOptions: string[],
  ): Promise<CustomFieldOptionReplacement[] | null> => {
    const removed = (definition.options ?? []).filter((option) => !nextOptions.includes(option))
    if (removed.length === 0) return []

    const shown = questionFor(nextOptions)
    if (shown) {
      return shown.flatMap(({ value }) => {
        const to = targets[value]
        return to && nextOptions.includes(to) ? [{ from: value, to }] : []
      })
    }

    setChecking(true)
    try {
      const usage = await fetchCustomFieldUsage(definition.id)
      const used = usage.values.filter(({ value }) => removed.includes(value))
      if (used.length === 0) return []
      setQuestion({ signature: JSON.stringify(nextOptions), used })
      setTargets({})
      return null
    } finally {
      setChecking(false)
    }
  }

  /** Saves the definition; `false` when the question about removed options is now on screen first. */
  const save = async (
    definition: CustomFieldDefinition,
    data: Omit<UpdateCustomFieldDefinitionPayload, 'version'>,
    options: string[],
  ) => {
    const isSelect = definition.type === 'SELECT'
    const replacements = isSelect ? await confirm(definition, options) : []
    if (replacements === null) return false
    const change = {
      ...data,
      ...(isSelect ? { options } : {}),
      ...(replacements.length > 0 ? { option_replacements: replacements } : {}),
    }
    // The server converts in batches and keeps an old option until all its records have moved.
    let pending = true
    while (pending) {
      const updated = await mutation.mutateAsync({
        id: definition.id,
        data: { ...change, version: Math.max(definition.version, written.current) },
      })
      written.current = updated.version
      pending = replacements.some(({ from }) => updated.options?.includes(from))
    }
    return true
  }

  const setTarget = (value: string, to: string) => setTargets((current) => ({ ...current, [value]: to }))

  return { questionFor, targets, setTarget, save, reset, rebase, isPending: mutation.isPending || checking }
}
