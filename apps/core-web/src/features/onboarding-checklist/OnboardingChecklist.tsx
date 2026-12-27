import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Check, X } from 'lucide-react'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useTenantSetupStatus, type TenantSetupStatus } from '@/api/tenant-setup'
import { formatMissingRates, getSetupStepPath, SETUP_STEP_IDS } from './onboarding-checklist-config'
import { SetupStatusError } from './SetupStatusError'
import { isOnboardingChecklistDismissed, markOnboardingChecklistDismissed } from './onboarding-checklist-storage'

export function OnboardingChecklist() {
  const { data: session } = useAuthSession()
  const access = useAccess()

  /** The checklist is for members who set the workshop up, the same ones that see the admin-only modules. */
  if (!session || !can(access, 'workshop.settings.update')) {
    return null
  }

  return <OnboardingChecklistCard key={session.userId} userId={session.userId} />
}

function OnboardingChecklistCard({ userId }: { userId: string }) {
  const { t } = useTranslation('common')
  const [dismissed, setDismissed] = useState(() => isOnboardingChecklistDismissed(userId))

  const { data: status, isError, refetch } = useTenantSetupStatus({ enabled: !dismissed })

  // Nothing until the status answered, so the card never flashes for tenants that are already set up.
  if (dismissed || (!status && !isError) || status?.nextStep === null) {
    return null
  }

  const handleDismiss = () => {
    markOnboardingChecklistDismissed(userId)
    setDismissed(true)
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
        <div className="space-y-1.5">
          <CardTitle className="text-base font-semibold">{t('onboarding.title')}</CardTitle>
          {status ? (
            <p className="text-sm text-muted-foreground" data-testid="onboarding-progress">
              {t('onboarding.progress', { done: status.doneCount, total: status.totalCount })}
            </p>
          ) : null}
        </div>
        <Button
          data-action-exempt="ui-state"
          variant="ghost"
          size="icon"
          onClick={handleDismiss}
          aria-label={t('onboarding.dismissAria')}
          title={t('onboarding.dismissTitle')}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </CardHeader>
      <CardContent>
        {status ? <SetupStepList status={status} /> : <SetupStatusError onRetry={() => void refetch()} />}
      </CardContent>
    </Card>
  )
}

function SetupStepList({ status }: { status: TenantSetupStatus }) {
  const { t } = useTranslation('common')
  const rates = formatMissingRates(status.unmappedTaxRates)
  return (
    <ol className="list-decimal space-y-3 pl-5">
      {SETUP_STEP_IDS.map((id) => {
        const done = status.steps[id]
        return (
          <li key={id} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <div className="flex flex-wrap items-center gap-x-2">
              {done ? (
                <>
                  <Check className="h-4 w-4 text-success" aria-hidden="true" />
                  <p className="text-sm font-medium text-muted-foreground line-through">
                    {t(`onboarding.steps.${id}.title`)}
                  </p>
                  <span className="sr-only">{t('onboarding.done')}</span>
                </>
              ) : (
                <p className="text-sm font-medium">{t(`onboarding.steps.${id}.title`)}</p>
              )}
              {id === 'accounting' && !done && rates ? (
                <p className="w-full text-xs text-muted-foreground">{t('onboarding.missingRates', { rates })}</p>
              ) : null}
            </div>
            {done ? null : (
              <Button asChild variant="outline" size="sm" className="self-start sm:self-auto">
                <Link to={getSetupStepPath(id, status)}>{t(`onboarding.steps.${id}.action`)}</Link>
              </Button>
            )}
          </li>
        )
      })}
    </ol>
  )
}
