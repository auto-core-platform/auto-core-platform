import type { ImportJobRow } from '@/api/imports'

export type ImportRowNameInfo = {
  /** Who already holds the row's e-mail. */
  emailMatch: { name: string; externalId: string | null; selectable: boolean } | null
  /** Old and new name when the row would rename a customer. */
  nameChange: { from: string; to: string } | null
}

type RawNormalized = {
  email_match?: { name?: unknown; external_id?: unknown; selectable?: unknown }
  name_change?: { from?: unknown; to?: unknown }
}

/** Reads the shared e-mail and rename details the customer dry run stores on a row. */
export function readImportRowNameInfo(row: ImportJobRow): ImportRowNameInfo {
  const normalized = (row.normalized ?? {}) as RawNormalized
  const match = normalized.email_match
  const change = normalized.name_change
  return {
    emailMatch: match
      ? {
          name: String(match.name ?? ''),
          externalId: typeof match.external_id === 'string' ? match.external_id : null,
          selectable: match.selectable === true,
        }
      : null,
    nameChange: change ? { from: String(change.from ?? ''), to: String(change.to ?? '') } : null,
  }
}
