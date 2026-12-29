import { useCallback, useRef, type ReactNode } from 'react'
import { toast } from 'sonner'

import { InteractionErrorMarker } from '@/components/data-table/data-table-states'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { useFailureList } from './use-failure-list'

type FieldFailure<TField extends string, TValue> = { field: TField; value: TValue }

type Options<TField extends string, TValue> = {
  /** Sends one field edit (`mutateAsync`). */
  save: (field: TField, value: TValue) => Promise<unknown>
  /** True when the cache shows the new value before the server answers; the editor then closes at once. */
  isOptimistic: (field: TField, value: TValue) => boolean
  successMessage: string
  /** Replaces the success toast, e.g. with an Undo toast built from the confirmed server result. */
  onSaved?: (result: unknown, field: TField, value: TValue) => void
  /** Toast fallback of a failed save; a function when the text depends on the field. */
  failureMessage: string | ((field: TField) => string)
  /** Toast text of a failed save; by default only a 403 gets the permission copy and the rest the fallback. */
  describeError?: (error: unknown, fallback: string) => string
  /** True when the caller already shows this refusal at the field, so no failure toast repeats it. */
  isShownAtField?: (error: unknown, field: TField) => boolean
  /** Names the record; its refused values then survive leaving the page. */
  keepKey?: string
}

/**
 * Inline field saves for ADR-0036 R1. An optimistic edit returns immediately; a rejection (the helper has already
 * restored the old value) keeps a visible marker with Retry and Dismiss until the user acts. A server-confirmed edit
 * is awaited and rethrown, so the editor stays open as before.
 */
export function useOptimisticFieldSave<TField extends string, TValue = string>({
  save,
  isOptimistic,
  successMessage,
  onSaved,
  failureMessage,
  describeError = getPermissionAwareErrorMessage,
  isShownAtField,
  keepKey,
}: Options<TField, TValue>) {
  const [failures, setFailures] = useFailureList<FieldFailure<TField, TValue>>(keepKey)
  // A later successful save closes the failure toast of an earlier one (AUT-2372).
  const failureToastIds = useRef<(string | number)[]>([])

  const clear = useCallback((field: TField) => {
    setFailures((current) => current.filter((failure) => failure.field !== field))
  }, [setFailures])

  const saveField = useCallback(
    async (field: TField, value: TValue) => {
      clear(field)
      const request = save(field, value)
      const reportFailure = (error: unknown) => {
        if (isShownAtField?.(error, field)) return
        const id = toast.error(describeError(error, typeof failureMessage === 'function' ? failureMessage(field) : failureMessage))
        if (id !== undefined) failureToastIds.current.push(id)
      }
      const reportSaved = (result: unknown) => {
        failureToastIds.current.splice(0).forEach((id) => toast.dismiss(id))
        if (onSaved) onSaved(result, field, value)
        else toast.success(successMessage)
      }
      if (!isOptimistic(field, value)) {
        try {
          reportSaved(await request)
        } catch (error) {
          reportFailure(error)
          throw error
        }
        return
      }
      void request.then(
        reportSaved,
        (error: unknown) => {
          setFailures((current) => [...current.filter((failure) => failure.field !== field), { field, value }])
          reportFailure(error)
        },
      )
    },
    [clear, describeError, failureMessage, isOptimistic, isShownAtField, onSaved, save, setFailures, successMessage],
  )

  const retry = useCallback(
    (failure: FieldFailure<TField, TValue>) => void saveField(failure.field, failure.value),
    [saveField],
  )

  return { saveField, failures, retry, dismiss: clear }
}

type FailuresProps<TField extends string, TValue> = {
  failures: FieldFailure<TField, TValue>[]
  /** Names the record and field, e.g. "Telefon wurde nicht gespeichert". */
  message: (field: TField) => string
  onRetry: (failure: FieldFailure<TField, TValue>) => void
  onDismiss: (field: TField) => void
  /** Label of the repeat button where "Reload" would mislead. */
  retryLabel?: string
  /** Shows what was typed, when the field itself is back on the old value. */
  detail?: (failure: FieldFailure<TField, TValue>) => ReactNode
}

export function FieldSaveFailures<TField extends string, TValue>({
  failures,
  message,
  onRetry,
  onDismiss,
  retryLabel,
  detail,
}: FailuresProps<TField, TValue>) {
  return failures.map((failure) => (
    <InteractionErrorMarker
      key={failure.field}
      message={message(failure.field)}
      onRetry={() => onRetry(failure)}
      onDismiss={() => onDismiss(failure.field)}
      retryLabel={retryLabel}
    >
      {detail?.(failure)}
    </InteractionErrorMarker>
  ))
}
