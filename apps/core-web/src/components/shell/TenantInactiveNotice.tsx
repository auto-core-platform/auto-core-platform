import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { usePlatformSession } from '@/api/platform-tenants'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

type TenantInactiveNoticeProps = {
  onSignOut: () => void
}

function PlatformTenantsLink() {
  const { t } = useTranslation('common')
  const platformSession = usePlatformSession(true)

  if (platformSession.data?.platformRole !== 'SUPER_ADMIN') return null

  return (
    <Button asChild className="min-h-11 w-full">
      <Link to="/platform/tenants">{t('tenantInactive.platformTenants')}</Link>
    </Button>
  )
}

export default function TenantInactiveNotice({ onSignOut }: TenantInactiveNoticeProps) {
  const { t } = useTranslation('common')

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/50 px-4 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>{t('tenantInactive.title')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert variant="destructive">
            <AlertDescription>{t('tenantInactive.message')}</AlertDescription>
          </Alert>
          <PlatformTenantsLink />
          <Button className="min-h-11 w-full" onClick={onSignOut} type="button" variant="secondary">
            {t('tenantInactive.signOut')}
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
