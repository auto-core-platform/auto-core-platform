import * as React from 'react'
import {
  fetchCustomFieldUsage,
  type CustomFieldDefinition,
  type CustomFieldOptionReplacement,
} from '@/api/custom-fields'

export type UsedOption = { value: string; count: number }

type Question = { signature: string; used: UsedOption[] }

/**
 * AUT-3531: before SELECT options in use are removed, the admin sees how many records hold them.
 * `confirm` returns the conversions to send, or `null` when the question is now on screen first.
 */
export function useOptionRemoval() {
  const [question, setQuestion] = React.useState<Question | null>(null)
  const [targets, setTargets] = React.useState<Record<string, string>>({})
  const [checking, setChecking] = React.useState(false)

  const reset = React.useCallback(() => {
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

  const setTarget = (value: string, to: string) => setTargets((current) => ({ ...current, [value]: to }))

  return { questionFor, targets, setTarget, confirm, checking, reset }
}
