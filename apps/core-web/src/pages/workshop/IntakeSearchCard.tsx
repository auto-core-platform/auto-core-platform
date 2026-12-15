import type { KeyboardEvent, Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

interface IntakeSearchCardProps {
  search: string
  onChange: (value: string) => void
  isLoading: boolean
  inputRef: Ref<HTMLInputElement>
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
}

/** The intake search box. */
export function IntakeSearchCard({ search, onChange, isLoading, inputRef, onKeyDown }: IntakeSearchCardProps) {
  const { t } = useTranslation('workshop')
  return (
    <Card data-tour="intake-search-results">
      <CardHeader>
        <CardTitle>{t('intakeDashboard.searchTitle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex gap-4">
          <Input
            data-tour="intake-search-input"
            placeholder={t('intakeDashboard.searchPlaceholder')}
            value={search}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            ref={inputRef}
            className="max-w-md"
          />
          {isLoading && <span className="flex items-center text-sm text-muted-foreground">{t('intakeDashboard.searching')}</span>}
        </div>
      </CardContent>
    </Card>
  )
}
