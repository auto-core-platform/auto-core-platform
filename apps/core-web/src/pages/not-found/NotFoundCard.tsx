import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

type NotFoundCardProps = {
  title?: string
  description?: string
  backTo?: string
  backLabel?: string
}

export function NotFoundCard({ title, description, backTo = '/', backLabel }: NotFoundCardProps = {}) {
  const { t } = useTranslation('common')

  return (
    <Card className="w-full max-w-sm text-center">
      <CardHeader>
        <CardTitle>{title ?? t('notFound.title')}</CardTitle>
        {description === '' ? null : <CardDescription>{description ?? t('notFound.description')}</CardDescription>}
      </CardHeader>
      <CardContent>
        <Button asChild className="w-full max-sm:min-h-11">
          <Link to={backTo}>{backLabel ?? t('notFound.goHome')}</Link>
        </Button>
      </CardContent>
    </Card>
  )
}
