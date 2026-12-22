import { useTranslation } from 'react-i18next'
import { Checkbox } from '../ui/checkbox'
import type { useIntakeLoaner } from '@/features/workshop/intake-loaner'

type IntakeLoaner = ReturnType<typeof useIntakeLoaner>

type Availability = NonNullable<IntakeLoaner['availability']['data']>['data']

/** Radio list of today's loaners; occupied ones are disabled. */
function LoanerList({ loaner, items }: { loaner: IntakeLoaner; items: Availability }) {
  const { t } = useTranslation('workshop')
  return (
    <ul className="space-y-1" role="radiogroup" aria-label={t('orderIntake.loaner.listAria')}>
      {items.map(({ vehicle, available }) => (
        <li key={vehicle.id}>
          <label
            className={`flex min-h-11 items-center justify-between gap-2 rounded-md border px-3 text-sm ${available ? 'cursor-pointer' : 'opacity-60'}`}
          >
            <span className="flex items-center gap-2">
              <input
                type="radio"
                name="intake-loaner-vehicle"
                value={vehicle.id}
                disabled={!available}
                checked={loaner.vehicleId === vehicle.id}
                onChange={() => loaner.setVehicleId(vehicle.id)}
              />
              {vehicle.displayName}
            </span>
            <span className="text-xs text-muted-foreground">
              {available ? t('orderIntake.loaner.free') : t('orderIntake.loaner.occupied')}
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
}

/** Loading, error, empty and list states of the loaner choices. */
function LoanerChoices({ loaner }: { loaner: IntakeLoaner }) {
  const { t } = useTranslation('workshop')
  const { data, isLoading, isError } = loaner.availability
  const items = data?.data ?? []
  const hasItems = items.length > 0
  return (
    <div className="space-y-1">
      {isLoading ? <p className="text-sm text-muted-foreground">{t('orderIntake.loaner.loading')}</p> : null}
      {isError ? <p role="alert" className="text-sm text-destructive">{t('orderIntake.loaner.loadError')}</p> : null}
      {!isLoading && !isError && !hasItems ? (
        <p className="text-sm text-muted-foreground">{t('orderIntake.loaner.empty')}</p>
      ) : null}
      {hasItems ? <p className="text-xs text-muted-foreground">{t(loaner.untilPickup ? 'orderIntake.loaner.untilPickup' : 'orderIntake.loaner.today')}</p> : null}
      <LoanerList loaner={loaner} items={items} />
      {hasItems && !loaner.vehicleId ? (
        <p className="text-xs text-muted-foreground">{t('orderIntake.loaner.pickHint')}</p>
      ) : null}
    </div>
  )
}

/** "Loaner needed" block of the intake dialog: today's free and occupied loaner vehicles. */
export function IntakeLoanerSection({ loaner }: { loaner: IntakeLoaner }) {
  const { t } = useTranslation('workshop')
  if (!loaner.allowed) return null

  return (
    <div className="space-y-2" data-testid="intake-loaner">
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
        <Checkbox
          checked={loaner.requested}
          onCheckedChange={(value) => loaner.setRequested(value === true)}
        />
        {t('orderIntake.loaner.needed')}
      </label>
      {loaner.requested ? <LoanerChoices loaner={loaner} /> : null}
    </div>
  )
}
