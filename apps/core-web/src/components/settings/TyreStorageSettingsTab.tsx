import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuthSession } from '@/api/auth-session'
import { useTyreStorageSettings, useUpdateTyreStorageSettings, type TyreStorageSettings } from '@/api/tyre-storage'
import { getErrorMessage } from '@/lib/error-utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SettingsLoadFailedState, SettingsTabLoadingState } from './settings-tab-shared'
import {
  buildTyreSettingsPayload,
  getTyreSettingsErrors,
  toTyreSettingsDraft,
  type TyreSettingsDraft,
  type TyreSettingsNumberField,
} from './tyre-storage-settings-form'

type FlagField = 'tyreQrScanEnabled' | 'tyrePrepareListEnabled'

function NumberField({
  field,
  label,
  draft,
  invalid,
  disabled,
  onChange,
}: {
  field: TyreSettingsNumberField
  label: string
  draft: TyreSettingsDraft
  invalid: boolean
  disabled: boolean
  onChange: (field: TyreSettingsNumberField, value: string) => void
}) {
  const { t } = useTranslation(['settings'])
  const id = `tyre-settings-${field}`
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        value={draft[field]}
        disabled={disabled}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        className="min-h-11"
        onChange={(e) => onChange(field, e.target.value)}
      />
      {invalid && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {t('settings:tyreStorage.invalid')}
        </p>
      )}
    </div>
  )
}

function FlagRow({
  id,
  label,
  checked,
  disabled,
  hint,
  onChange,
}: {
  id: string
  label: string
  checked: boolean
  disabled: boolean
  hint?: string
  onChange?: (value: boolean) => void
}) {
  return (
    <div className="flex min-h-11 items-center gap-3">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange?.(value === true)}
        className="h-5 w-5"
      />
      <Label htmlFor={id} className="flex min-h-11 items-center">
        {label}
      </Label>
      {hint && <InfoHint label={hint}>{hint}</InfoHint>}
    </div>
  )
}

function TyreStorageSettingsForm({ settings, canManage }: { settings: TyreStorageSettings; canManage: boolean }) {
  const { t } = useTranslation(['settings'])
  const updateMutation = useUpdateTyreStorageSettings()
  const [draft, setDraft] = React.useState(() => toTyreSettingsDraft(settings))
  React.useEffect(() => setDraft(toTyreSettingsDraft(settings)), [settings])

  const errors = getTyreSettingsErrors(draft)
  const setFlag = (field: FlagField, value: boolean) => setDraft((prev) => ({ ...prev, [field]: value }))
  const setNumber = (field: TyreSettingsNumberField, value: string) =>
    setDraft((prev) => ({ ...prev, [field]: value }))

  const handleSave = async () => {
    const payload = buildTyreSettingsPayload(draft)
    if (!payload) return
    try {
      await updateMutation.mutateAsync(payload)
      toast.success(t('settings:tyreStorage.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('settings:tyreStorage.saveFailed')))
    }
  }

  const numberProps = (field: TyreSettingsNumberField) => ({
    field,
    draft,
    invalid: errors.includes(field),
    disabled: !canManage,
    onChange: setNumber,
  })

  return (
    <div className="space-y-6 rounded-lg border border-border bg-card p-4 shadow-sm sm:p-6" data-testid="tyre-storage-settings">
      <section className="space-y-1">
        <FlagRow
          id="tyre-settings-qr"
          label={t('settings:tyreStorage.qrScan')}
          checked={draft.tyreQrScanEnabled}
          disabled={!canManage}
          onChange={(value) => setFlag('tyreQrScanEnabled', value)}
        />
        <FlagRow
          id="tyre-settings-prepare"
          label={t('settings:tyreStorage.prepareList')}
          checked={draft.tyrePrepareListEnabled}
          disabled={!canManage}
          onChange={(value) => setFlag('tyrePrepareListEnabled', value)}
        />
        <FlagRow
          id="tyre-settings-receipt"
          label={t('settings:tyreStorage.receipt')}
          checked={settings.tyreStorageReceiptEnabled}
          disabled
          hint={t('settings:tyreStorage.receiptHint')}
        />
      </section>
      <section className="grid gap-4 sm:grid-cols-2">
        <NumberField {...numberProps('prepareLeadWorkingDays')} label={t('settings:tyreStorage.leadDays')} />
        <NumberField {...numberProps('dueForSwapDays')} label={t('settings:tyreStorage.dueWindow')} />
      </section>
      <section className="space-y-3">
        <h3 className="text-sm font-semibold">{t('settings:tyreStorage.swapDates')}</h3>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <NumberField {...numberProps('summerSwapDay')} label={t('settings:tyreStorage.summerDay')} />
          <NumberField {...numberProps('summerSwapMonth')} label={t('settings:tyreStorage.summerMonth')} />
          <NumberField {...numberProps('winterSwapDay')} label={t('settings:tyreStorage.winterDay')} />
          <NumberField {...numberProps('winterSwapMonth')} label={t('settings:tyreStorage.winterMonth')} />
        </div>
      </section>
      {canManage && (
        <Button
          type="button"
          className="min-h-11"
          disabled={updateMutation.isPending || errors.length > 0}
          onClick={() => void handleSave()}
        >
          {t('settings:tyreStorage.save')}
        </Button>
      )}
    </div>
  )
}

export function TyreStorageSettingsTab() {
  const { t } = useTranslation(['settings'])
  const session = useAuthSession()
  const role = session.data?.activeRole
  const canManage = role === 'ADMIN' || role === 'OWNER'
  const { data: settings, isLoading, isError, refetch } = useTyreStorageSettings()

  if (isLoading) return <SettingsTabLoadingState className="py-12" />
  if (isError || !settings) {
    return <SettingsLoadFailedState message={t('settings:tyreStorage.loadFailed')} onRetry={() => void refetch()} />
  }
  return <TyreStorageSettingsForm settings={settings} canManage={canManage} />
}
