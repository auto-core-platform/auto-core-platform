import { useTranslation } from 'react-i18next'

import { useAccess } from '@/access/use-access'
import { ContactValue } from '@/components/contact/ContactValue'
import { phoneDetails } from '@/components/customers/customer-phone-text'
import { CustomerPhoneLine } from '@/components/customers/CustomerOtherPhones'
import { CUSTOMER_FIELD_MAX_LENGTH } from '@/constants/field-limits'
import { createCustomerPageActions } from '@/features/actions/customer-vehicle-page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { customerPhoneNumbers } from '@/lib/phone-digits'
import type { CustomerDetailResponse } from './customer-detail-model'
import { CustomerPhonesDialog } from './CustomerPhonesDialog'

type CustomerPhonesFieldProps = {
  customer: CustomerDetailResponse
  readOnly: boolean
  /** Inline save of the only number. */
  onSavePhone: (value: string, seen: string) => Promise<void> | void
  /** The dialog saved another preferred number. */
  onPreferredSaved: (phone: string) => void
}

/** AUT-4905: the preferred number, below it the further ones. One plain number is edited in place, as before. */
export function CustomerPhonesField({ customer, readOnly, onSavePhone, onPreferredSaved }: CustomerPhonesFieldProps) {
  const { t } = useTranslation('customers')
  const { t: tCommon } = useTranslation('common')
  const access = useAccess()
  const navigation = useRecordActionNavigation()
  const dialog = useActionDialogParam(ENTITY_ACTION_IDS.customerEditPhones)
  const { editPhones } = createCustomerPageActions(t)
  const [preferred, ...further] = customerPhoneNumbers(customer)
  const details = preferred ? phoneDetails(preferred, tCommon) : ''
  // An inline edit would silently clear kind and note, so only the dialog edits such a list.
  const dialogOnly = details !== '' || further.length > 0

  return (
    <div className='w-full min-w-0'>
      <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.phone')}</div>
      {/* Without kind and note the field keeps the full width for its editor. */}
      <div className={details ? 'flex min-w-0 flex-wrap items-center gap-x-2' : undefined}>
        <ContactValue
          kind='phone'
          value={customer.phone}
          onSave={onSavePhone}
          maxLength={CUSTOMER_FIELD_MAX_LENGTH.phone}
          placeholder={t('detail.placeholders.phone')}
          emptyText={readOnly ? '—' : t('detail.empty.phone')}
          ariaLabel={t('detail.aria.phone')}
          readOnly={readOnly || dialogOnly}
        />
        {details ? <span className='min-w-0 break-words text-sm text-muted-foreground'>{details}</span> : null}
      </div>
      {further.length > 0 ? (
        <ul aria-label={tCommon('customerPhones.others')} data-testid='customer-further-phones'>
          {further.map((entry) => (
            <li key={entry.phone}>
              <CustomerPhoneLine entry={entry} callable />
            </li>
          ))}
        </ul>
      ) : null}
      <RegistryActionButton
        variant='link'
        size='sm'
        className='h-auto min-h-11 px-0'
        action={editPhones}
        record={customer}
        runContext={navigation}
        access={access}
      />
      {readOnly ? null : (
        <CustomerPhonesDialog customer={customer} onPreferredSaved={onPreferredSaved} {...dialog} />
      )}
    </div>
  )
}
