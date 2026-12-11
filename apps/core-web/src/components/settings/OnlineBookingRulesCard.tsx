import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateOnlineBookingSettings } from '@/api/online-booking'
import { getErrorMessage } from '@/lib/error-utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import {
  RULE_KEYS,
  RULE_LIMITS,
  changedRules,
  draftFromRules,
  isRuleValid,
  type OnlineBookingRules,
} from './online-booking-rules'

export function OnlineBookingRulesCard({ rules, canManage }: { rules: OnlineBookingRules; canManage: boolean }) {
  const { t } = useTranslation(['settings'])
  const updateMutation = useUpdateOnlineBookingSettings()
  const [draft, setDraft] = React.useState(() => draftFromRules(rules))
  React.useEffect(() => setDraft(draftFromRules(rules)), [rules])

  const allValid = RULE_KEYS.every((key) => isRuleValid(key, draft[key]))
  const dirty = Object.keys(changedRules(rules, draft)).length > 0

  const handleSave = async () => {
    try {
      await updateMutation.mutateAsync(changedRules(rules, draft))
      toast.success(t('settings:onlineBooking.rules.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('settings:onlineBooking.saveFailed')))
    }
  }

  return (
    <section className="space-y-3" data-testid="online-booking-rules">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-semibold">{t('settings:onlineBooking.rules.title')}</h3>
        <InfoHint label={t('settings:onlineBooking.rules.info')}>{t('settings:onlineBooking.rules.info')}</InfoHint>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {RULE_KEYS.map((key) => {
          const invalid = !isRuleValid(key, draft[key])
          return (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={`online-booking-rule-${key}`}>{t(`settings:onlineBooking.rules.${key}`)}</Label>
              <Input
                id={`online-booking-rule-${key}`}
                type="number"
                inputMode="numeric"
                min={RULE_LIMITS[key].min}
                max={RULE_LIMITS[key].max}
                value={draft[key]}
                disabled={!canManage}
                aria-invalid={invalid}
                className="max-sm:min-h-11"
                onChange={(e) => setDraft((prev) => ({ ...prev, [key]: e.target.value }))}
              />
              <p className={invalid ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                {t('settings:onlineBooking.rules.range', RULE_LIMITS[key])}
              </p>
            </div>
          )
        })}
      </div>
      {canManage && (
        <Button
          type="button"
          className="max-sm:min-h-11"
          disabled={updateMutation.isPending || !dirty || !allValid}
          onClick={handleSave}
        >
          {t('settings:onlineBooking.rules.save')}
        </Button>
      )}
    </section>
  )
}
