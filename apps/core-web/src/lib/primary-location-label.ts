/** "Code — Name" plus "+N" when further bins hold stock; one format for the parts list and Ctrl+K. */
export function primaryLocationLabel(label: string, more?: number | null): string {
  return more && more > 0 ? `${label} +${more}` : label
}
