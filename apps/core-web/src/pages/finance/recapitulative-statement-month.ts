/** The month the statement is usually filed for, as `YYYY-MM`. */
export function previousMonth(today: Date): string {
  const month = new Date(Date.UTC(today.getFullYear(), today.getMonth() - 1, 1))
  return month.toISOString().slice(0, 7)
}
