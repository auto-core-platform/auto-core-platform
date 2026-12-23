import type { ImportJobRow } from '@/api/imports'

export type ImportRowNameInfo = {
  /** Who already holds the row's e-mail. */
  emailMatch: { name: string; externalId: string | null; selectable: boolean } | null
  /** Old and new name when the row would rename a customer. */
  nameChange: { from: string; to: string } | null
}

type RawNormalized = {
  email_match?: { name?: unknown; external_id?: unknown; account_number?: unknown; selectable?: unknown }
  name_change?: { from?: unknown; to?: unknown }
}

/** Customers show the source's number, suppliers their account number. */
function holderNumber(match: NonNullable<RawNormalized['email_match']>): string | null {
  const number = match.external_id ?? match.account_number
  return typeof number === 'string' && number !== '' ? number : null
}

/** Reads the shared e-mail and rename details a customer or supplier dry run stores on a row. */
export function readImportRowNameInfo(row: ImportJobRow): ImportRowNameInfo {
  const normalized = (row.normalized ?? {}) as RawNormalized
  const match = normalized.email_match
  const change = normalized.name_change
  return {
    emailMatch: match
      ? {
          name: String(match.name ?? ''),
          externalId: holderNumber(match),
          selectable: match.selectable === true,
        }
      : null,
    nameChange: change ? { from: String(change.from ?? ''), to: String(change.to ?? '') } : null,
  }
}
