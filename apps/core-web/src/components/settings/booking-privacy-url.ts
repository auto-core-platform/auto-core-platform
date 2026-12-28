/** Why the privacy link cannot be saved: nothing changed, or not an http(s) address. Empty removes the link. */
export function privacyUrlProblem(draft: string, stored: string | null): 'unchanged' | 'invalid' | null {
  const value = draft.trim()
  if (value === (stored ?? '')) return 'unchanged'
  if (value === '') return null
  const parsed = safeUrl(value)
  const isWeb = parsed?.protocol === 'https:' || parsed?.protocol === 'http:'
  return isWeb && parsed.hostname.includes('.') && !parsed.username ? null : 'invalid'
}

function safeUrl(value: string): URL | null {
  try {
    return new URL(value)
  } catch {
    return null
  }
}
