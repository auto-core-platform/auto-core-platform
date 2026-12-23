import { normalizeApiError } from '@/api/api-error'
import {
  SELLER_VALIDATED_FIELDS,
  sellerFieldErrorsFromIssues,
  validateSellerFields,
  type SellerFieldErrors,
  type SellerValidatedField,
} from '@/lib/legal-entity-seller-validation'

type SellerValidatedValues = Record<SellerValidatedField, string>

/** Fields with a validation error keep their last saved value in the PATCH, so the valid fields still save. */
export function withoutInvalidFields<T extends SellerValidatedValues>(
  snapshot: T,
  saved: T,
  errors: SellerFieldErrors,
): T {
  const next = { ...snapshot }
  for (const field of SELLER_VALIDATED_FIELDS) {
    if (errors[field]) next[field] = saved[field]
  }
  return next
}

type SaveSellerSnapshotArgs<T extends SellerValidatedValues, TResult> = {
  snapshot: T
  saved: T
  country: 'AT' | 'DE'
  /** Fields the server already rejected; they are not sent again until edited. */
  serverErrors?: SellerFieldErrors
  send: (sendable: T) => Promise<TResult>
  onServerIssues: (errors: SellerFieldErrors) => void
}

/** AUT-3391: the PATCH body carries only fields that differ from the saved state, so other people's changes stay. */
export function changedFields<T extends { id: string }>(next: T, saved: T): Partial<T> & { id: string } {
  const changes = Object.entries(next).filter(([key, value]) => !Object.is(value, saved[key as keyof T]))
  return { ...(Object.fromEntries(changes) as Partial<T>), id: next.id }
}

/**
 * Takes the server state over for every field the user neither changed nor typed in since sending. Changed fields
 * keep their text, except the `normalized` ones the server rewrites.
 */
export function adoptServerState<T extends Record<string, string>>({
  current,
  sent,
  saved,
  server,
  normalized,
}: {
  current: T
  sent: T
  saved: T
  server: T
  normalized: readonly (keyof T)[]
}): T {
  const next = { ...current }
  for (const key of Object.keys(server) as (keyof T)[]) {
    const unchanged = sent[key] === saved[key]
    if (current[key] === sent[key] && (unchanged || normalized.includes(key))) next[key] = server[key]
  }
  return next
}

/** Runs the tasks one after the other, so each one compares against the result of the one before. */
export function createSaveQueue() {
  let last: Promise<unknown> = Promise.resolve()
  return <TResult>(task: () => Promise<TResult>): Promise<TResult> => {
    const result = last.then(task, task)
    last = result
    return result
  }
}

/**
 * Sends the snapshot without its invalid fields. When the server still rejects fields with `field_issues`, those
 * fields are reported and the PATCH is retried once without them. Returns null when there is nothing to send.
 */
export async function saveSellerSnapshot<T extends SellerValidatedValues, TResult>({
  snapshot,
  saved,
  country,
  serverErrors = {},
  send,
  onServerIssues,
}: SaveSellerSnapshotArgs<T, TResult>): Promise<{ sent: T; result: TResult } | null> {
  let blocked = { ...serverErrors, ...validateSellerFields(snapshot, country) }
  for (let attempt = 0; ; attempt += 1) {
    const sent = withoutInvalidFields(snapshot, saved, blocked)
    if (JSON.stringify(sent) === JSON.stringify(saved)) return null
    try {
      return { sent, result: await send(sent) }
    } catch (error) {
      const issues = sellerFieldErrorsFromIssues(normalizeApiError(error)?.violations ?? [])
      if (attempt > 0 || Object.keys(issues).length === 0) throw error
      onServerIssues(issues)
      blocked = { ...blocked, ...issues }
    }
  }
}
