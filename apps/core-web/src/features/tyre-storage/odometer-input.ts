/** Keeps digits only, so "45.300", "45,300" and "45 300" all become "45300". */
export function sanitizeOdometer(raw: string): string {
  return raw.replace(/\D/g, '')
}

/** Digits with a thousands dot for display ("45300" -> "45.300"). */
export function formatOdometer(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}
