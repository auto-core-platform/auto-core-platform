import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CustomFieldDefinition } from '@/api/custom-fields'
import { describeCustomValue, isCustomFieldConflict } from './field-conflict'

type Conflict = { input: unknown; reloaded: boolean }

/**
 * AUT-4284: the refused input of one field. Once the record was read again, the next save is based on the
 * stored value instead of the one the editor opened with, so it can go through.
 */
export function useFieldConflict(
  def: CustomFieldDefinition,
  rawValue: unknown,
  onReload: (() => Promise<unknown>) | undefined,
) {
  const { t, i18n } = useTranslation('common')
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const describe = (value: unknown) => describeCustomValue(def, value, i18n.language, t)

  const notice =
    conflict && onReload
      ? {
          input: describe(conflict.input),
          stored: conflict.reloaded ? describe(rawValue) : null,
          onReload: async () => {
            await onReload()
            setConflict((current) => current && { ...current, reloaded: true })
          },
        }
      : null

  return {
    notice,
    /** The stored value was read again after the refusal. */
    reloaded: conflict?.reloaded ?? false,
    seenValue: (seen: unknown) => (conflict?.reloaded ? (rawValue ?? null) : seen),
    clear: () => setConflict(null),
    /** True when the error is a conflict this field now shows itself. */
    capture: (error: unknown, input: unknown) => {
      if (!onReload || !isCustomFieldConflict(error)) return false
      setConflict({ input, reloaded: false })
      return true
    },
  }
}
