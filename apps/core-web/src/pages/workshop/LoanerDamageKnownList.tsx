import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { createLoanerDamageActions, loanerDamageRepairedActionId } from '@/features/actions/loaner-damage-actions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useLoanerRunHandlers } from '@/features/actions/use-loaner-run-handlers'
import { useLoanerDamagePhoto, useLoanerVehicleDamages, type LoanerDamage } from '@/api/loaner-vehicles'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { LoanerFormButton } from './LoanerFormButton'
import { formatDate } from '@/lib/format'

export type LoanerDamageConfirm = { checked: boolean; onChange: (checked: boolean) => void; error?: boolean }

function KnownStatus({ loading, failed, empty }: { loading: boolean; failed: boolean; empty: boolean }) {
  const { t } = useTranslation('workshop')
  if (loading) return <p className='text-sm text-muted-foreground'>{t('loaner.damage.loading')}</p>
  if (failed) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('loaner.damage.loadFailed')}
      </p>
    )
  }
  if (!empty) return null
  return (
    <p className='text-sm text-muted-foreground' data-testid='loaner-damage-empty'>
      {t('loaner.damage.none')}
    </p>
  )
}

function KnownDamagePhoto({ damage }: { damage: LoanerDamage }) {
  const { t } = useTranslation('workshop')
  const [shown, setShown] = useState(false)
  const { data, isError } = useLoanerDamagePhoto(damage.loanerVehicleId, damage.id, shown)
  if (data) {
    return <img src={data.photoDataUrl} alt={t('loaner.damage.photoAlt')} className='mt-1 max-h-48 rounded object-contain' />
  }
  return (
    <LoanerFormButton variant='outline' className='mt-1 h-11' disabled={shown && !isError} onClick={() => setShown(true)}>
      {isError ? t('loaner.damage.photoLoadFailed') : t('loaner.damage.photoShow')}
    </LoanerFormButton>
  )
}

/** Marks one damage repaired after a confirmation; it then leaves the list. */
function RepairedButton({ damage }: { damage: LoanerDamage }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { repairLoanerDamages } = useLoanerRunHandlers()
  return (
    <RegistryActionByIdButton
      definitions={createLoanerDamageActions(t)}
      actionId={loanerDamageRepairedActionId(damage.id)}
      record={{ id: damage.loanerVehicleId, loanerVehicleId: damage.loanerVehicleId, damages: [damage] }}
      runContext={{ repairLoanerDamages }}
      access={access}
      label={t('loaner.damage.repaired')}
      showIcon={false}
      className='mt-1 h-11'
    />
  )
}

function DamageConfirm({ confirm }: { confirm: LoanerDamageConfirm }) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-1'>
      <div className='flex items-center gap-3'>
        <Checkbox
          id='handover-damage-confirm'
          checked={confirm.checked}
          aria-invalid={confirm.error}
          onCheckedChange={(checked) => confirm.onChange(checked === true)}
        />
        <Label htmlFor='handover-damage-confirm' className='text-base'>
          {t('loaner.damage.confirm')}
        </Label>
      </div>
      {confirm.error ? (
        <p role='alert' className='text-sm text-destructive'>
          {t('loaner.damage.confirmRequired')}
        </p>
      ) : null}
    </div>
  )
}

/** Known damages of the vehicle (carried over from earlier loans); at hand-over the adviser confirms them. */
export function LoanerDamageKnownList({ vehicleId, confirm }: { vehicleId: string | null | undefined; confirm?: LoanerDamageConfirm }) {
  const { t } = useTranslation('workshop')
  const { data, isLoading, isError } = useLoanerVehicleDamages(vehicleId)
  if (!vehicleId) return null
  const known = data?.data ?? []
  return (
    <div className='space-y-3'>
      <h3 className='text-sm font-semibold'>{t('loaner.damage.knownTitle')}</h3>
      <KnownStatus loading={isLoading} failed={isError} empty={!isLoading && !isError && known.length === 0} />
      {known.length > 0 ? (
        <ul className='space-y-2' data-testid='loaner-damage-known'>
          {known.map((damage) => (
            <li key={damage.id} className='flex items-start gap-3 rounded-md border border-border p-2 text-sm'>
              <div className='min-w-0'>
                <p className='font-medium'>
                  {t(`loaner.damage.zone.${damage.zone}`)} · {formatDate(damage.createdAt)}
                </p>
                <p className='break-words text-muted-foreground'>{damage.note}</p>
                {damage.hasPhoto ? <KnownDamagePhoto damage={damage} /> : null}
                <RepairedButton damage={damage} />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {confirm && known.length > 0 ? <DamageConfirm confirm={confirm} /> : null}
    </div>
  )
}
