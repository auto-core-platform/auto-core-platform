export const KPI_TARGET_MIN = 1
export const KPI_TARGET_MAX = 200

/** Input text to the value sent: empty clears the target (null), a number from 1 to 200 with at most 2 decimals is kept, anything else is invalid. */
export function parseTargetInput(text: string): number | null | 'invalid' {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (!/^\d+([.,]\d{1,2})?$/.test(trimmed)) return 'invalid'
  const value = Number(trimmed.replace(',', '.'))
  return value >= KPI_TARGET_MIN && value <= KPI_TARGET_MAX ? value : 'invalid'
}

/** API value ("85.00") to the input text ("85", "85,5"). */
export function formatTargetInput(value: string | null | undefined): string {
  if (value == null) return ''
  return String(Number(value)).replace('.', ',')
}
