import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useSaveDunningSettings, type DunningSettings } from '@/api/dunning'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createDunningActions } from '@/features/actions/dunning-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { DunningLevelFields } from './dunning-level-fields'
import { levelProblem, toDraft, toSettingsInput, type LevelDraft } from './dunning-level-draft'

export function DunningLevelsForm({ settings }: { settings: DunningSettings }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = useMemo(() => createDunningActions(t), [t])
  const save = useSaveDunningSettings()
  const [drafts, setDrafts] = useState<LevelDraft[]>(() => settings.levels.map(toDraft))
  const [b2bFlatFee, setB2bFlatFee] = useState(settings.b2b_flat_fee_enabled)
  const input = toSettingsInput(drafts, b2bFlatFee)
  const problem = input ? levelProblem(input) : null
  const reason = input
    ? problem && t(`dunning.settings.${problem.key}`, { level: problem.level })
    : t('dunning.settings.invalid')

  const submit = async () => {
    if (!input || reason) return
    try {
      await save.mutateAsync(input)
      toast.success(t('dunning.settings.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('dunning.settings.saveFailed')))
    }
  }

  const change = (level: number, patch: Partial<LevelDraft>) =>
    setDrafts((current) => current.map((draft) => (draft.level === level ? { ...draft, ...patch } : draft)))

  return (
    <div className='space-y-4'>
      {drafts.map((draft) => (
        <DunningLevelFields key={draft.level} draft={draft} onChange={(patch) => change(draft.level, patch)} />
      ))}
      <div className='space-y-1'>
        <p className='text-sm font-medium'>{t('dunning.settings.companies')}</p>
        <div className='flex min-h-11 items-center gap-3'>
          <Checkbox
            id='dunning-b2b-flat-fee'
            checked={b2bFlatFee}
            onCheckedChange={(checked) => setB2bFlatFee(checked === true)}
          />
          <Label htmlFor='dunning-b2b-flat-fee' className='flex min-h-11 items-center'>
            {t('dunning.settings.b2bFlatFee')}
          </Label>
        </div>
      </div>
      <div>
        <RegistryActionButton
          className='min-h-11 w-full sm:w-auto'
          variant='default'
          action={actions.saveSettings}
          record={{}}
          runContext={{ save: () => void submit() }}
          access={access}
          loading={save.isPending}
          disabled={Boolean(reason)}
          aria-describedby={reason ? 'dunning-settings-reason' : undefined}
        />
        <DisabledReason id='dunning-settings-reason' reason={reason} className='mt-1' />
      </div>
    </div>
  )
}
