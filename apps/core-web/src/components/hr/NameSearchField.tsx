import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'

type NameSearchFieldProps = {
  label: string
  value: string
  onChange: (value: string) => void
  /** People the typed name matches; announced while a term is entered. */
  matchCount: number
  /** Enter with exactly one match. */
  onPickOnly?: () => void
}

export function NameSearchField({ label, value, onChange, matchCount, onPickOnly }: NameSearchFieldProps) {
  const { t } = useTranslation('hr')
  return (
    <div className='space-y-1'>
      <Input
        data-list-filter
        type='search'
        aria-label={label}
        placeholder={label}
        value={value}
        className='min-h-11 w-full'
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          if (matchCount === 1) onPickOnly?.()
        }}
      />
      <p role='status' className='text-sm text-muted-foreground empty:hidden'>
        {value.trim() ? (matchCount ? t('nameSearch.hits', { count: matchCount }) : t('nameSearch.none')) : null}
      </p>
    </div>
  )
}
