import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { useDebouncedSearchDraft } from '@/hooks/useDebouncedSearchDraft'
import { RECEIVABLES_SEARCH_MAX_LENGTH } from '@/lib/receivables-filter'

/** Search box of the open items; the typed text reaches the URL after a short pause. */
export function ReceivablesSearchField({ value, onChange }: { value: string; onChange: (value: string | undefined) => void }) {
  const { t } = useTranslation('finance')
  const commit = useCallback((next: string) => onChange(next || undefined), [onChange])
  const [draft, setDraft] = useDebouncedSearchDraft(value, commit)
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
