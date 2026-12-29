import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '../ui/checkbox'
import { Label } from '../ui/label'
import { LoanerPickerlNotice } from '@/pages/workshop/LoanerPickerlNotice'
import { PickupDateTimeField } from './PickupDateTimeField'
import { LoanerLongPeriodConfirm } from '@/pages/workshop/LoanerLongPeriodConfirm'
import type { useIntakeLoaner } from '@/features/workshop/intake-loaner'
import { loanerVehicleOptionLabel } from '@/pages/workshop/loaner-vehicle-label'

type IntakeLoaner = ReturnType<typeof useIntakeLoaner>

type Availability = NonNullable<IntakeLoaner['availability']['data']>['data']

function occupancyText(t: TFunction<'workshop'>, available: boolean, orderNumber: string | undefined) {
  if (available) return t('orderIntake.loaner.free')
  return orderNumber ? t('loaner.availability.openOrder', { orderNumber }) : t('orderIntake.loaner.occupied')
}

/** Radio list of the loaners for the period; occupied ones are disabled. */
function LoanerList({ loaner, items }: { loaner: IntakeLoaner; items: Availability }) {
  const { t } = useTranslation('workshop')
  return (
    <ul className="space-y-1" role="radiogroup" aria-label={t('orderIntake.loaner.listAria')}>
      {items.map(({ vehicle, available, openOrderNumber }) => (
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
              {loanerVehicleOptionLabel(vehicle)}
            </span>
            <span className="text-xs text-muted-foreground">
              {occupancyText(t, available, openOrderNumber)}
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
}

/** One end of the loan period: visible label, date and 24-hour time. */
function PeriodField({ id, label, timeLabel, value, onChange, onTextInvalidChange }: {
  id: string
  label: string
  timeLabel: string
  value: string
  onChange: (value: string) => void
  onTextInvalidChange: (invalid: boolean) => void
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <PickupDateTimeField id={id} value={value} onChange={onChange} timeLabel={timeLabel} onTextInvalidChange={onTextInvalidChange} />
    </div>
  )
}

function LoanerPeriodFields({ loaner }: { loaner: IntakeLoaner }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="space-y-1">
      <div className="grid gap-2 sm:grid-cols-2">
        <PeriodField
          id="intake-loaner-from"
          label={t('orderIntake.loaner.from')}
          timeLabel={t('orderIntake.loaner.fromTime')}
          value={loaner.range.from}
          onChange={(from) => loaner.change({ from })}
          onTextInvalidChange={loaner.setFromTextInvalid}
        />
        <PeriodField
          id="intake-loaner-to"
          label={t('orderIntake.loaner.to')}
          timeLabel={t('orderIntake.loaner.toTime')}
          value={loaner.range.to}
          onChange={(to) => loaner.change({ to })}
          onTextInvalidChange={loaner.setToTextInvalid}
        />
      </div>
      {loaner.periodValid ? null : (
        <p role="alert" className="text-sm text-destructive">{t('loaner.availability.invalidRange')}</p>
      )}
    </div>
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
      <LoanerList loaner={loaner} items={items} />
      {hasItems && !loaner.vehicleId ? (
        <p className="text-xs text-muted-foreground">{t('orderIntake.loaner.pickHint')}</p>
      ) : null}
    </div>
  )
}

/** "Loaner needed" block of the intake dialog: loan period with its free and occupied loaner vehicles. */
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
      {loaner.requested ? (
        <>
          <LoanerPeriodFields loaner={loaner} />
          {loaner.long ? (
            <LoanerLongPeriodConfirm id="intake-loaner-long" checked={loaner.longConfirmed} onChange={loaner.setLongConfirmed} />
          ) : null}
          {loaner.periodValid ? <LoanerChoices loaner={loaner} /> : null}
          <LoanerPickerlNotice
            pickerl={loaner.availability.data?.data.find((item) => item.vehicle.id === loaner.vehicleId)?.vehicle.pickerl}
            from={loaner.range.from}
            to={loaner.range.to}
          />
        </>
      ) : null}
    </div>
  )
}
