import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { InfoHint } from '@/components/ui/info-hint'
import { TASK_COST_BEARERS } from '@/features/actions/task-cost-bearer-actions'
import type { IntakeWhoPaysState } from '@/features/workshop/use-intake-who-pays'
import { PayerSettingsHint } from './PayerSettingsHint'

function BearerChoice({ state }: { state: IntakeWhoPaysState }) {
  const { t } = useTranslation(['workshop', 'enums'])
  const name = useId()
  const missing = state.payerStatus === 'MISSING' || state.payerStatus === 'AMBIGUOUS'
  return (
    <fieldset className="space-y-1" data-testid="intake-who-pays">
      <legend className="sr-only">{t('workshop:whoPays.title')}</legend>
      <div className="flex items-center gap-1">
        <span className="text-sm font-medium">{t('workshop:whoPays.title')}</span>
        <InfoHint label={t('workshop:whoPays.title')}>{t('workshop:whoPays.info')}</InfoHint>
      </div>
      <div className="flex flex-wrap gap-x-4">
        {TASK_COST_BEARERS.map((bearer) => (
          <label key={bearer} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input
              type="radio"
              name={name}
              className="size-4 shrink-0 accent-primary"
              checked={state.bearer === bearer}
              onChange={() => state.select(bearer)}
            />
            {t(`enums:costBearer.${bearer}`)}
          </label>
        ))}
      </div>
      {missing ? <PayerSettingsHint ambiguous={state.payerStatus === 'AMBIGUOUS'} /> : null}
    </fieldset>
  )
}

/** AUT-3911: who pays the new work, and another invoice recipient (the way to bill an insurer). */
export function IntakeWhoPays({ state, customerId }: { state: IntakeWhoPaysState; customerId: string | undefined }) {
  const { t } = useTranslation('workshop')
  if (state.hidden) return null
  return (
    <div className="space-y-2">
      {state.splitEnabled ? <BearerChoice state={state} /> : null}
      <div className="max-w-sm space-y-1" data-testid="intake-invoice-recipient">
        <span className="text-sm font-medium">{t('whoPays.recipient')}</span>
        <BillToCustomerPicker
          value={state.recipient}
          excludeId={customerId}
          onChange={state.setRecipient}
          labels={{
            none: t('whoPays.recipientNone'),
            search: t('taskPayer.search'),
            loading: t('taskPayer.searching'),
            empty: t('taskPayer.empty'),
            clear: t('whoPays.recipientClear'),
            ariaLabel: t('whoPays.recipient'),
          }}
        />
      </div>
    </div>
  )
}
