import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAttendanceRules, useUpdateAttendanceRules, type AttendanceRules } from '@/api/hr-attendance-rules'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DateField, guardDateSubmit } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { getErrorMessage } from '@/lib/error-utils'
import { parseDraft, parseRuleValue, RULE_FIELDS, toDraft, toStoredProfile, type RuleDraft } from './attendance-rules-form'

const PROFILES = ['adult', 'youth'] as const
type Profile = (typeof PROFILES)[number]
const SAVE_REASON_ID = 'attendance-rules-save-reason'

function ProfileFields({ profile, draft, onChange, onReset }: {
  profile: Profile
  draft: RuleDraft
  onChange: (next: RuleDraft) => void
  onReset: () => void
}) {
  const { t } = useTranslation('hr')
  return (
    <fieldset className='space-y-3 rounded-lg border bg-card p-4' data-testid={`attendance-rules-${profile}`}>
      <legend className='px-1 text-base font-semibold'>{t(`clock.rules.profile.${profile}`)}</legend>
      <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
        {RULE_FIELDS.map((field) => {
          const id = `rules-${profile}-${field.key}`
          return (
            <div key={field.key} className='space-y-1'>
              <Label htmlFor={id}>{t(`clock.rules.field.${field.key}`)}</Label>
              <Input
                id={id}
                className='min-h-11'
                inputMode='decimal'
                value={draft[field.key]}
                aria-invalid={parseRuleValue(draft[field.key], field) === undefined}
                onChange={(event) => onChange({ ...draft, [field.key]: event.target.value })}
              />
            </div>
          )
        })}
      </div>
      <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={onReset}>
        {t('clock.rules.useDefaults')}
      </Button>
    </fieldset>
  )
}

function RulesForm({ rules, names }: { rules: AttendanceRules; names: ReadonlyMap<string, string> }) {
  const { t } = useTranslation('hr')
  const update = useUpdateAttendanceRules()
  const [drafts, setDrafts] = useState(() => ({ adult: toDraft(rules.adult), youth: toDraft(rules.youth) }))
  const [youthUntil, setYouthUntil] = useState<Record<string, string>>(() =>
    Object.fromEntries(rules.youthEmployees.map((entry) => [entry.employeeId, entry.youthUntil ?? ''])),
  )
  const adult = parseDraft(drafts.adult)
  const youth = parseDraft(drafts.youth)
  const reason = adult && youth ? null : t('clock.rules.invalid')

  const save = async () => {
    if (!adult || !youth) return
    const stored = new Map(rules.youthEmployees.map((entry) => [entry.employeeId, entry.youthUntil ?? '']))
    try {
      await update.mutateAsync({
        adult: toStoredProfile(adult, rules.adultDefault),
        youth: toStoredProfile(youth, rules.youthDefault),
        youthEmployees: Object.entries(youthUntil)
          .filter(([id, value]) => value !== (stored.get(id) ?? ''))
          .map(([employeeId, value]) => ({ employeeId, youthUntil: value || null })),
      })
      toast.success(t('clock.rules.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('clock.rules.saveFailed')))
    }
  }

  return (
    <form className='space-y-4' onSubmit={guardDateSubmit(() => void save())} noValidate>
      {PROFILES.map((profile) => (
        <ProfileFields
          key={profile}
          profile={profile}
          draft={drafts[profile]}
          onChange={(draft) => setDrafts((current) => ({ ...current, [profile]: draft }))}
          onReset={() => setDrafts((current) => ({ ...current, [profile]: toDraft(rules[`${profile}Default`]) }))}
        />
      ))}
      <fieldset className='space-y-2 rounded-lg border bg-card p-4' data-testid='attendance-rules-youth-employees'>
        <legend className='px-1 text-base font-semibold'>{t('clock.rules.youthUntil')}</legend>
        {[...names].map(([employeeId, name]) => (
          <div key={employeeId} className='flex flex-wrap items-center justify-between gap-2'>
            <Label htmlFor={`youth-${employeeId}`}>{name}</Label>
            <DateField
              id={`youth-${employeeId}`}
              className='w-44'
              value={youthUntil[employeeId] ?? ''}
              onChange={(value) => setYouthUntil((current) => ({ ...current, [employeeId]: value }))}
            />
          </div>
        ))}
      </fieldset>
      <div className='space-y-1'>
        <Button type='submit' className='min-h-11' disabled={update.isPending || reason !== null} aria-describedby={disabledReasonDescribedBy(SAVE_REASON_ID, reason)}>
          {t('clock.rules.save')}
        </Button>
        <DisabledReason id={SAVE_REASON_ID} reason={reason} />
      </div>
    </form>
  )
}

/** AUT-3010: working time limits of the business (OWNER/ADMIN). */
export function AttendanceRulesSettings({ names }: { names: ReadonlyMap<string, string> }) {
  const { t } = useTranslation('hr')
  const { data, error } = useAttendanceRules()
  return (
    <section className='space-y-4' aria-labelledby='attendance-rules-heading'>
      <div className='flex items-center gap-2'>
        <h2 id='attendance-rules-heading' className='text-lg font-semibold'>{t('clock.rules.title')}</h2>
        <InfoHint label={t('clock.rules.hintLabel')}>{t('clock.rules.info')}</InfoHint>
      </div>
      {error ? (
        <Alert variant='destructive'>
          <AlertTitle>{t('clock.rules.loadFailed')}</AlertTitle>
          <AlertDescription>{getErrorMessage(error, t('clock.rules.loadFailed'))}</AlertDescription>
        </Alert>
      ) : null}
      {data ? <RulesForm rules={data} names={names} /> : error ? null : <Skeleton className='h-48 w-full' />}
    </section>
  )
}
