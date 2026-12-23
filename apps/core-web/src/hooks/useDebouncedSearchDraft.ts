import { useEffect, useRef, useState } from 'react'

const SEARCH_DEBOUNCE_MS = 300

/**
 * Text of a search box whose committed term lives elsewhere (the URL). The trimmed text is committed after a short
 * pause; a new `value` from outside (Back, reset) replaces the text.
 */
export function useDebouncedSearchDraft(value: string, onCommit: (next: string) => void) {
  const [draft, setDraft] = useState(value)
  const sent = useRef<string | null>(null)
  useEffect(() => {
    // The box's own term can arrive after the next keystroke and must not overwrite it.
    const own = sent.current === value
    sent.current = null
    if (!own) setDraft((current) => (current.trim() === value ? current : value))
  }, [value])
  useEffect(() => {
    const next = draft.trim()
    if (next === value) return undefined
    const timer = window.setTimeout(() => {
      sent.current = next
      onCommit(next)
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [draft, value, onCommit])
  return [draft, setDraft] as const
}
