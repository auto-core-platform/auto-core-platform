import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { isCustomerDriver, MAX_LOANER_DRIVERS, type LoanerDriverDraft, type LoanerDriverErrors } from './loaner-drivers'
import type { LoanerDrivers } from './use-loaner-drivers'

function TickRow({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className='flex min-h-11 items-center gap-3'>
      <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      <Label htmlFor={id} className='flex min-h-11 flex-1 items-center text-base'>
        {label}
      </Label>
    </div>
  )
}

function ErrorText({ id, text }: { id: string; text?: string }) {
  if (!text) return null
  return (
    <p id={id} role='alert' className='text-sm text-destructive'>
      {text}
    </p>
  )
}

function TextField(props: { id: string; label: string; value: string; required?: boolean; error?: string; maxLength: number; onChange: (value: string) => void }) {
  const errorId = `${props.id}-error`
  return (
    <div className='space-y-1'>
      <Label htmlFor={props.id} className={props.required ? REQUIRED_LABEL_CLASS : undefined}>
        {props.label}
      </Label>
      <Input
        id={props.id}
        className='h-11'
        value={props.value}
        maxLength={props.maxLength}
        aria-required={props.required}
        aria-invalid={Boolean(props.error)}
        aria-describedby={props.error ? errorId : undefined}
        onChange={(event) => props.onChange(event.target.value)}
      />
      <ErrorText id={errorId} text={props.error} />
    </div>
  )
}

function IdentityFields({ prefix, driver, errors, onChange }: FieldsProps) {
  const { t } = useTranslation('workshop')
  const required = (field: keyof LoanerDriverErrors) => (errors[field] ? t('loaner.drivers.missing') : undefined)
  return (
    <>
      <TextField id={`${prefix}-name`} label={t('loaner.drivers.name')} value={driver.name} required maxLength={200} error={required('name')} onChange={(name) => onChange({ name })} />
      <TextField id={`${prefix}-street`} label={t('loaner.drivers.street')} value={driver.street} required maxLength={200} error={required('street')} onChange={(street) => onChange({ street })} />
      <div className='grid grid-cols-[7rem_1fr] gap-2'>
        <TextField id={`${prefix}-zip`} label={t('loaner.drivers.zip')} value={driver.zip} required maxLength={20} error={required('zip')} onChange={(zip) => onChange({ zip })} />
        <TextField id={`${prefix}-city`} label={t('loaner.drivers.city')} value={driver.city} required maxLength={100} error={required('city')} onChange={(city) => onChange({ city })} />
      </div>
      <TextField id={`${prefix}-country`} label={t('loaner.drivers.country')} value={driver.country} maxLength={100} onChange={(country) => onChange({ country })} />
    </>
  )
}

type FieldsProps = {
  prefix: string
  driver: LoanerDriverDraft
  errors: LoanerDriverErrors
  onChange: (patch: Partial<LoanerDriverDraft>) => void
}

function LicenceFields({ prefix, driver, errors, onChange }: FieldsProps) {
  const { t } = useTranslation('workshop')
  const id = `${prefix}-valid-until`
  const error = errors.validUntil ? t(errors.validUntil === 'expired' ? 'loaner.drivers.expired' : 'loaner.drivers.missing') : undefined
  return (
    <>
      <div className='grid gap-2 sm:grid-cols-2'>
        <div className='space-y-1'>
          <Label htmlFor={id} className={driver.noExpiry ? undefined : REQUIRED_LABEL_CLASS}>
            {t('loaner.drivers.validUntil')}
          </Label>
          <DateField
            id={id}
            anyYear
            value={driver.validUntil}
            disabled={driver.noExpiry}
            required={!driver.noExpiry}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(validUntil) => onChange({ validUntil })}
          />
          <ErrorText id={`${id}-error`} text={error} />
        </div>
        <TextField id={`${prefix}-class`} label={t('loaner.drivers.licenceClass')} value={driver.licenceClass} maxLength={20} onChange={(licenceClass) => onChange({ licenceClass })} />
      </div>
      <TickRow id={`${prefix}-no-expiry`} label={t('loaner.drivers.noExpiry')} checked={driver.noExpiry} onChange={(noExpiry) => onChange({ noExpiry })} />
    </>
  )
}

/** Who takes the car, further drivers with their licence data, and the permission to drive abroad (AUT-3990). */
export function LoanerDriverSection({ drivers }: { drivers: LoanerDrivers }) {
  const { t } = useTranslation('workshop')
  const { form } = drivers
  return (
    <div className='space-y-4'>
      {form.drivers.map((driver, index) => {
        const prefix = `handover-driver-${index}`
        const fields = {
          prefix,
          driver,
          errors: drivers.errors[index],
          onChange: (patch: Partial<LoanerDriverDraft>) => drivers.updateDriver(driver.key, patch),
        }
        return (
          <fieldset key={driver.key} className='space-y-3 rounded-md border border-border p-3'>
            <legend className='px-1 text-sm font-medium'>
              {index === 0 ? t('loaner.drivers.driver') : t('loaner.drivers.additional', { number: index })}
            </legend>
            {index === 0 ? (
              <TickRow id='handover-customer-drives' label={t('loaner.drivers.customerDrives')} checked={form.customerDrives} onChange={(customerDrives) => drivers.update({ customerDrives })} />
            ) : null}
            {isCustomerDriver(form, index) ? null : <IdentityFields {...fields} />}
            <LicenceFields {...fields} />
            {index > 0 ? (
              <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => drivers.removeDriver(driver.key)}>
                {t('loaner.drivers.remove')}
              </Button>
            ) : null}
          </fieldset>
        )
      })}
      {form.drivers.length < MAX_LOANER_DRIVERS ? (
        <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={drivers.addDriver}>
          {t('loaner.drivers.add')}
        </Button>
      ) : null}
      <TickRow id='handover-abroad' label={t('loaner.drivers.abroad')} checked={form.abroad} onChange={(abroad) => drivers.update({ abroad })} />
      {form.abroad ? (
        <TextField
          id='handover-countries'
          label={t('loaner.drivers.countries')}
          value={form.countries}
          required
          maxLength={200}
          error={drivers.countriesError ? t('loaner.drivers.missing') : undefined}
          onChange={(countries) => drivers.update({ countries })}
        />
      ) : null}
    </div>
  )
}
