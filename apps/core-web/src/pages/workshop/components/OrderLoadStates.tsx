import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

import { DetailSkeleton } from '@/components/ui/skeleton-presets'

export function OrderLoading() {
  const { t } = useTranslation('workshop')
  return <DetailSkeleton label={t('orderDetail.loading')} />
}

export function OrderNotFound() {
  const { t } = useTranslation('workshop')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">
          {t('orderDetail.notFoundTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground mb-4">
          {t('orderDetail.notFoundDescription')}
        </p>
        <Button asChild>
          <Link to='/workshop/orders'>{t('orderDetail.backToOrders')}</Link>
        </Button>
      </CardContent>
    </Card>
  )
}
