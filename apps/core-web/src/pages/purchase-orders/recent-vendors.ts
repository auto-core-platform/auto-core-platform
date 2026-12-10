const KEY = 'purchase-order-recent-vendors'
const MAX_RECENT = 5

export function readRecentVendorIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

export function rememberVendorId(id: string) {
  try {
    const next = [id, ...readRecentVendorIds().filter((existing) => existing !== id)].slice(0, MAX_RECENT)
    window.localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Recent vendors are a convenience; storage may be unavailable.
  }
}
