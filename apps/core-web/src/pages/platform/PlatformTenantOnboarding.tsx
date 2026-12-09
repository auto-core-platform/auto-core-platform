import { Check, Circle } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { PlatformTenant } from '@/api/platform-tenants'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { InfoHint } from '@/components/ui/info-hint'

type Onboarding = PlatformTenant['onboarding']
type StepId = keyof Onboarding['steps']

const STEP_ORDER: ReadonlyArray<StepId> = ['adminInvited', 'legalEntity', 'site', 'financeSettings', 'firstData']

export function isOnboardingOpen(tenant: PlatformTenant) {
  return tenant.onboarding.doneCount < tenant.onboarding.totalCount
}

export function OnboardingProgressCell({ onboarding }: { onboarding: Onboarding }) {
  const { t } = useTranslation('platform')
  const done = onboarding.doneCount === onboarding.totalCount
  return (
    <span
      className={done ? 'text-sm font-medium text-success' : 'text-sm font-medium'}
      aria-label={t('tenants.onboarding.progressLabel', { done: onboarding.doneCount, total: onboarding.totalCount })}
    >
      {onboarding.doneCount}/{onboarding.totalCount}
    </span>
  )
}

export function OnboardingChecklist({ onboarding }: { onboarding: Onboarding }) {
  const { t } = useTranslation('platform')
  return (
    <section className='space-y-2 rounded-md border border-border p-3' aria-labelledby='tenant-onboarding-heading'>
      <div className='flex items-center gap-2'>
        <h3 id='tenant-onboarding-heading' className='text-sm font-medium'>
          {t('tenants.onboarding.title')} {onboarding.doneCount}/{onboarding.totalCount}
        </h3>
        <InfoHint label={t('tenants.onboarding.hintLabel')}>{t('tenants.onboarding.hintText')}</InfoHint>
      </div>
      <ul className='space-y-1'>
        {STEP_ORDER.map((step) => {
          const done = onboarding.steps[step]
          return (
            <li key={step} className='flex min-h-8 items-center gap-2 text-sm' data-step-done={done}>
              {done ? (
                <Check className='h-4 w-4 text-success' aria-hidden />
              ) : (
                <Circle className='h-4 w-4 text-muted-foreground' aria-hidden />
              )}
              <span className={done ? 'text-muted-foreground' : step === onboarding.nextStep ? 'font-medium' : undefined}>
                {t(`tenants.onboarding.steps.${step}`)}
              </span>
              {step === onboarding.nextStep ? (
                <span className='rounded bg-muted px-1.5 py-0.5 text-xs' data-testid='tenant-onboarding-next'>
                  {t('tenants.onboarding.upNext')}
                </span>
              ) : null}
              <span className='sr-only'>
                {done ? t('tenants.onboarding.done') : t('tenants.onboarding.open')}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function OnboardingOpenFilter({
  active,
  onToggle,
  checkedLimit,
}: {
  active: boolean
  onToggle: () => void
  /** Set when the filter only looked at the newest tenants. */
  checkedLimit?: number
}) {
  const { t } = useTranslation('platform')
  return (
    <div className='flex min-h-11 items-center gap-2'>
      <Checkbox id='tenant-onboarding-open-filter' checked={active} onCheckedChange={onToggle} />
      <Label htmlFor='tenant-onboarding-open-filter' className='cursor-pointer text-sm'>
        {t('tenants.onboarding.filterOpen')}
      </Label>
      {active && checkedLimit ? (
        <span className='text-xs text-muted-foreground' role='status'>
          {t('tenants.onboarding.filterCapped', { count: checkedLimit })}
        </span>
      ) : null}
    </div>
  )
}
