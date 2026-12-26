import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { Checkbox } from '@/components/ui/checkbox'
import { canManageVehicleParties } from '@/features/actions/action-role-predicates'
import type { PayerMissingField } from '@/features/workshop/order-payer'
import type { OrderPayerChoiceState } from '@/features/workshop/use-order-payer-choice'
import { formatIsoDateOnly } from '@/lib/format'

/** Says what a company payer lacks, before the invoice has to. */
export function PayerMissingHint({ missing }: { missing: PayerMissingField[] }) {
  const { t } = useTranslation('workshop')
  if (missing.length === 0) return null
  const fields = missing.map((field) => (field === 'address' ? t('payer.missingAddress') : t('payer.missingVatId')))
  return (
    <p role='alert' className='text-sm text-warning' data-testid='payer-missing'>
      {t('payer.missing', { fields: fields.join(', ') })}
    </p>
  )
}

/** The question "for all future orders?", for who may change the car. */
function RememberPayer({ state }: { state: OrderPayerChoiceState }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  if (!canManageVehicleParties(access)) return null
  return (
    <label className='flex min-h-11 cursor-pointer items-center gap-2 text-sm'>
      <Checkbox style={{ minHeight: 0 }} checked={state.forFuture} onCheckedChange={(checked) => state.setForFuture(checked === true)} />
      {t('payer.forFuture')}
    </label>
  )
}

/** "Zahler: … (am Fahrzeug hinterlegt)" with the other stored payers one click away. */
export function OrderPayerChoice({ state }: { state: OrderPayerChoiceState }) {
  const { t } = useTranslation('workshop')
  const name = useId()
  const { proposal, options, selectedId } = state
  if (state.loadFailed) {
    return <p role='alert' className='text-sm text-destructive'>{t('payer.loadFailed')}</p>
  }
  if (!proposal) return null
  const selected = options.find((option) => option.id === selectedId) ?? options[0]
  const sources = {
    VEHICLE: t('payer.sourceVehicle'),
    CUSTOMER_DEFAULT: t('payer.sourceCustomer'),
    CUSTOMER: null,
  }
  const source = state.changed ? t('payer.sourceThisOrder') : sources[selected.source]
  const label = (payerName: string | null) => payerName ?? t('payer.customerPays')

  return (
    <fieldset className='space-y-1 rounded-lg border p-3' data-testid='order-payer'>
      <legend className='sr-only'>{t('payer.title')}</legend>
      <p className='text-sm font-medium break-words' data-testid='order-payer-current'>
        {t('payer.current', { name: label(selected.name) })}
        {source ? ` (${source})` : ''}
      </p>
      {proposal.expired ? (
        <p role='alert' className='text-sm text-warning' data-testid='order-payer-expired'>
          {proposal.expired.role === 'LEASING'
            ? t('payer.leasingExpired', { date: formatIsoDateOnly(proposal.expired.valid_to) })
            : t('payer.billToExpired', { date: formatIsoDateOnly(proposal.expired.valid_to), name: proposal.expired.name })}
        </p>
      ) : null}
      {options.length > 1 ? (
        <div>
          {options.map((option) => (
            <label key={option.id ?? 'self'} className='flex min-h-11 cursor-pointer items-center gap-2 text-sm'>
              <input
                type='radio'
                name={name}
                className='size-4 shrink-0 accent-primary'
                checked={option.id === selected.id}
                onChange={() => state.select(option.id)}
              />
              <span className='min-w-0 break-words'>{label(option.name)}</span>
            </label>
          ))}
        </div>
      ) : null}
      <PayerMissingHint missing={selected.missing} />
      {state.changed ? <RememberPayer state={state} /> : null}
    </fieldset>
  )
}
