import { getErrorBody } from '@/lib/error-utils'

export type ImportNumberReading = 'thousands' | 'decimal'

/** The value the server could not read without help, e.g. "1.200". */
export type ImportNumberQuestion = { value: string; column: string }

export function readImportNumberQuestion(error: unknown): ImportNumberQuestion | null {
  const body = getErrorBody(error)
  if (body?.code !== 'IMPORT_AMBIGUOUS_NUMBER_FORMAT') return null
  const { value, column } = body
  return typeof value === 'string' && typeof column === 'string' ? { value, column } : null
}
