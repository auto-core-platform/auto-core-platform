import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

interface IntakeSearchCardProps {
  search: string
  onChange: (value: string) => void
  isLoading: boolean
}

/** The intake search box. */
export function IntakeSearchCard({ search, onChange, isLoading }: IntakeSearchCardProps) {
  const { t } = useTranslation('workshop')
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('intakeDashboard.searchTitle')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex gap-4">
          <Input
            placeholder={t('intakeDashboard.searchPlaceholder')}
            value={search}
            onChange={(e) => onChange(e.target.value)}
            className="max-w-md"
          />
          {isLoading && <span className="flex items-center text-sm text-muted-foreground">{t('intakeDashboard.searching')}</span>}
        </div>
      </CardContent>
    </Card>
  )
}
