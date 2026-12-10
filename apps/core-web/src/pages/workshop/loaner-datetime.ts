/** `datetime-local` value (local time) of an ISO string, or of now when none is given. */
export function toLocalDateTimeInput(iso?: string) {
  if (!iso) {
    const now = new Date()
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset())
    return now.toISOString().slice(0, 16)
  }
  const date = new Date(iso)
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 16)
}
