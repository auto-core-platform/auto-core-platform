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
  /** Invalid fields outside the validated set (required fields); they keep their saved value too. */
  keepSaved?: ReadonlyArray<keyof T>
  send: (sendable: T) => Promise<TResult>
  onServerIssues: (errors: SellerFieldErrors) => void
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
  keepSaved = [],
  send,
  onServerIssues,
}: SaveSellerSnapshotArgs<T, TResult>): Promise<{ sent: T; result: TResult } | null> {
  let blocked = { ...serverErrors, ...validateSellerFields(snapshot, country) }
  for (let attempt = 0; ; attempt += 1) {
    const sent = withoutInvalidFields(snapshot, saved, blocked)
    for (const field of keepSaved) sent[field] = saved[field]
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
