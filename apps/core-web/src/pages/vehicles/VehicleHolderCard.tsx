import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'
import { ContactValue } from '@/components/contact/ContactValue'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { getCustomerName, type VehicleDetailResponse } from './vehicle-detail-model'

const noopSave = () => undefined

/** AUT-3650: the holder with phone leads the vehicle detail, so it is visible without scrolling on a phone and tablet. */
export function VehicleHolderCard({ vehicle }: { vehicle: VehicleDetailResponse }) {
  const { t } = useTranslation('vehicles')
  const access = useAccess()
  const actionNavigation = useRecordActionNavigation()
  const { customer } = vehicle
  return (
    <Card>
      <CardHeader className='flex-row items-center justify-between gap-2 space-y-0'>
        <CardTitle className='text-base font-semibold'>{t('detail.customer')}</CardTitle>
        <RegistryActionButton
          size='sm'
          className='h-7 px-2'
          action={createVehiclePageActions(t).changeCustomer}
          record={vehicle}
          runContext={actionNavigation}
          access={access}
        />
      </CardHeader>
      <CardContent className='text-sm'>
        {customer ? (
          <Link
            className='inline-flex min-h-6 items-center font-medium hover:underline max-sm:min-h-11'
            to={`/customers/${customer.id}`}
            data-testid='vehicle-customer-link'
          >
            {getCustomerName(customer)}
          </Link>
        ) : (
          <span className='font-medium'>{t('shared.unassigned')}</span>
        )}
        {customer?.phone ? (
          <div className='flex items-center gap-1'>
            <ContactValue kind='phone' value={customer.phone} ariaLabel={t('detail.customer')} onSave={noopSave} readOnly />
            <CustomerOtherPhones phones={customer.further_phones} shown={[customer.phone]} callable />
          </div>
        ) : null}
        {customer?.email ? (
          <div>
            <ContactValue kind='email' value={customer.email} ariaLabel={t('detail.customer')} onSave={noopSave} readOnly />
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
