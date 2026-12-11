import { useTranslation } from 'react-i18next'
import { useLoanerVehicleDamages } from '@/api/loaner-vehicles'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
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
              {damage.photoDataUrl ? (
                <img src={damage.photoDataUrl} alt={t('loaner.damage.photoAlt')} className='h-14 w-14 rounded object-cover' />
              ) : null}
              <div className='min-w-0'>
                <p className='font-medium'>
                  {t(`loaner.damage.zone.${damage.zone}`)} · {formatDate(damage.createdAt)}
                </p>
                <p className='break-words text-muted-foreground'>{damage.note}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {confirm && known.length > 0 ? <DamageConfirm confirm={confirm} /> : null}
    </div>
  )
}
