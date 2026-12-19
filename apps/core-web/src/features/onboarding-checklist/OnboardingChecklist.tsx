import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Check, X } from 'lucide-react'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ONBOARDING_CHECKLIST_STEPS } from './onboarding-checklist-config'
import { useOnboardingChecklistProgress } from './onboarding-checklist-progress'
import { isOnboardingChecklistDismissed, markOnboardingChecklistDismissed } from './onboarding-checklist-storage'

export function OnboardingChecklist() {
  const { data: session } = useAuthSession()
  const access = useAccess()

  /** The static checklist is for members who set the workshop up, the same ones that see the admin-only modules. */
  if (!session || !can(access, 'workshop.settings.update')) {
    return null
  }

  return <OnboardingChecklistCard key={session.userId} userId={session.userId} tenantId={session.activeTenant.id} />
}

function OnboardingChecklistCard({ userId, tenantId }: { userId: string; tenantId: string }) {
  const { t } = useTranslation('common')
  const [dismissed, setDismissed] = useState(() => isOnboardingChecklistDismissed(userId))

  const progress = useOnboardingChecklistProgress(tenantId, !dismissed)

  if (dismissed || !progress.settled || progress.allDone) {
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
          <p className="text-sm text-muted-foreground" data-testid="onboarding-progress">
            {t('onboarding.progress', { done: progress.doneCount, total: ONBOARDING_CHECKLIST_STEPS.length })}
          </p>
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
        <ol className="list-decimal space-y-3 pl-5">
          {ONBOARDING_CHECKLIST_STEPS.map((step) => {
            const done = progress.doneIds.has(step.id)
            return (
              <li key={step.id} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="flex items-center gap-2">
                  {done ? (
                    <>
                      <Check className="h-4 w-4 text-success" aria-hidden="true" />
                      <p className="text-sm font-medium text-muted-foreground line-through">
                        {t(`onboarding.steps.${step.id}.title`)}
                      </p>
                      <span className="sr-only">{t('onboarding.done')}</span>
                    </>
                  ) : (
                    <p className="text-sm font-medium">{t(`onboarding.steps.${step.id}.title`)}</p>
                  )}
                </div>
                {done ? null : (
                  <Button asChild variant="outline" size="sm" className="self-start sm:self-auto">
                    <Link to={step.to}>{t(`onboarding.steps.${step.id}.action`)}</Link>
                  </Button>
                )}
              </li>
            )
          })}
        </ol>
      </CardContent>
    </Card>
  )
}
