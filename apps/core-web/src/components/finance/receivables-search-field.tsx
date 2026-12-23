import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { RECEIVABLES_SEARCH_MAX_LENGTH } from '@/lib/receivables-filter'

const SEARCH_DEBOUNCE_MS = 300

/** Search box of the open items; the typed text reaches the URL after a short pause. */
export function ReceivablesSearchField({ value, onChange }: { value: string; onChange: (value: string | undefined) => void }) {
  const { t } = useTranslation('finance')
  const [draft, setDraft] = useState(value)
  // Follows reset and Back, but keeps a trailing space the user is still typing.
  useEffect(() => setDraft((current) => (current.trim() === value ? current : value)), [value])
  useEffect(() => {
    if (draft.trim() === value) return
    const timer = window.setTimeout(() => onChange(draft.trim() || undefined), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [draft, value, onChange])
  return (
    <div role='search' className='relative w-full'>
      <Search className='pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground' aria-hidden='true' />
      <Input
        data-list-filter
        type='search'
        className='min-h-11 w-full pl-9'
        aria-label={t('receivables.filters.search')}
        placeholder={t('receivables.filters.searchPlaceholder')}
        maxLength={RECEIVABLES_SEARCH_MAX_LENGTH}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
    </div>
  )
}
