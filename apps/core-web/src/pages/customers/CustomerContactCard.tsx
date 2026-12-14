import { Phone, Mail, MapPin } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useUpdateCustomer } from '@/api/customers'
import { CUSTOMER_FIELD_MAX_LENGTH, type CustomerField } from '@/constants/field-limits'
import { ContactValue } from '@/components/contact/ContactValue'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { isCustomerUpdateOptimisticEligible } from '@/features/interaction/customer-vehicle-update-eligibility'
import { ClientValidationError } from '@/api/api-error'
import { missingCustomerNameFields, type CustomerNameField } from '@/components/customers/customer-name-rules'
import { FieldSaveFailures, useOptimisticFieldSave } from '@/features/interaction/use-optimistic-field-save'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { LegacyNumbers } from '@/components/LegacyNumbers'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { TyreSetsSummary } from '@/features/tyre-storage/TyreSetsSummary'
import { CustomFieldsSection } from '@/components/custom-fields/CustomFieldsSection'
import { CustomerSalutationSection } from './CustomerSalutationSection'
import { CustomerBlockEditorSection } from '@/components/customers/CustomerBlockEditorSection'
import { CustomerPaymentTermsEditorSection } from '@/components/customers/CustomerPaymentTermsEditorSection'
import { CustomerBillToField } from './CustomerBillToField'
import type { CustomerDetailResponse } from './customer-detail-model'
import { describeCustomerFieldError, hasCustomerFieldError } from './customer-field-error'

function useSaveCustomerField(customerId: string) {
  const { t } = useTranslation('customers')
  const updateCustomer = useUpdateCustomer()

  // The refusal's code is translated (never the English API text); a reason shown at an open editor needs no toast.
  return useOptimisticFieldSave<CustomerField, string>({
    save: (field, value) => updateCustomer.mutateAsync({ id: customerId, data: { [field]: value } }),
    isOptimistic: (field, value) => isCustomerUpdateOptimisticEligible({ data: { [field]: value } }),
    successMessage: t('detail.updated'),
    failureMessage: t('detail.updateFailed'),
    isShownAtField: (error, field) =>
      !isCustomerUpdateOptimisticEligible({ data: { [field]: '' } }) && hasCustomerFieldError(error, field),
  })
}

const NAME_FIELDS: readonly CustomerField[] = ['first_name', 'last_name', 'company_name']

/** Text at the field for a refused name edit; other refusals keep the toast and the marker. */
function describeNameError(error: unknown) {
  return error instanceof ClientValidationError ? error.userMessage : null
}

/** Reason at a field: a name check of this card first, then the API's code (taken e-mail, invalid UID, 400). */
const describeFieldError = (field: CustomerField) => (error: unknown) =>
  error instanceof ClientValidationError ? error.userMessage : describeCustomerFieldError(error, field)

export function CustomerContactCard({ customer }: { customer: CustomerDetailResponse }) {
  const { t } = useTranslation('customers')
  const updateCustomer = useUpdateCustomer()
  const { saveField, failures, retry, dismiss } = useSaveCustomerField(customer.id)
  // The last name cannot be cleared: say so at the field before sending, as the create dialog does.
  const handleSaveCustomerField = (field: CustomerField, value: string) => {
    // Only the field being edited is flagged: clearing it is refused, other legacy gaps stay editable.
    const missing = NAME_FIELDS.includes(field) && missingCustomerNameFields({ ...customer, [field]: value }).includes(field as CustomerNameField)
    if (missing) {
      throw new ClientValidationError(
        t(field === 'company_name' ? 'dialog.errors.companyNameRequired' : field === 'first_name' ? 'dialog.errors.firstNameRequired' : 'dialog.errors.nameRequired'),
        'name',
      )
    }
    return saveField(field, value)
  }
  const record = customer.type === 'COMPANY' ? customer.company_name : `${customer.first_name} ${customer.last_name}`

  return (
    <Card className='lg:col-span-1'>
      <CardHeader>
        <CardTitle className='text-base font-semibold'>{t('detail.contactInformation')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-4'>
        <FieldSaveFailures
          failures={failures}
          message={(field) => t('detail.fieldSaveFailed', { record, field: t(`detail.fieldLabels.${field}`) })}
          onRetry={retry}
          onDismiss={dismiss}
        />
        <LegacyNumbers
          legacyIds={customer.legacy_ids}
          sourceLabel={(source) => t('detail.fields.legacyNumberSource', { source })}
        />
        {customer.type === 'COMPANY' ? (
          <div className='space-y-2'>
            <div>
              <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.companyName')}</div>
              <InlineEdit
                value={customer.company_name}
                onSave={(nextValue) => handleSaveCustomerField('company_name', nextValue)}
                describeSaveError={describeNameError}
                maxLength={CUSTOMER_FIELD_MAX_LENGTH.company_name}
                placeholder={t('detail.placeholders.companyName')}
                emptyText={t('detail.empty.companyName')}
                ariaLabel={t('detail.aria.companyName')}
              />
            </div>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-2'>
              <div>
                <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.contactFirstName')}</div>
                <InlineEdit
                  value={customer.first_name}
                  onSave={(nextValue) => handleSaveCustomerField('first_name', nextValue)}
                  describeSaveError={describeNameError}
                  maxLength={CUSTOMER_FIELD_MAX_LENGTH.first_name}
                  placeholder={t('detail.placeholders.firstName')}
                  emptyText={t('detail.empty.firstName')}
                  ariaLabel={t('detail.aria.contactFirstName')}
                />
              </div>
              <div>
                <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.contactLastName')}</div>
                <InlineEdit
                  value={customer.last_name}
                  onSave={(nextValue) => handleSaveCustomerField('last_name', nextValue)}
                  describeSaveError={describeNameError}
                  maxLength={CUSTOMER_FIELD_MAX_LENGTH.last_name}
                  placeholder={t('detail.placeholders.lastName')}
                  emptyText={t('detail.empty.lastName')}
                  ariaLabel={t('detail.aria.contactLastName')}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className='grid grid-cols-1 sm:grid-cols-2 gap-2'>
            <div>
              <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.firstName')}</div>
              <InlineEdit
                value={customer.first_name}
                onSave={(nextValue) => handleSaveCustomerField('first_name', nextValue)}
                describeSaveError={describeNameError}
                maxLength={CUSTOMER_FIELD_MAX_LENGTH.first_name}
                placeholder={t('detail.placeholders.firstName')}
                emptyText={t('detail.empty.firstName')}
                ariaLabel={t('detail.aria.firstName')}
              />
            </div>
            <div>
              <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.lastName')}</div>
              <InlineEdit
                value={customer.last_name}
                onSave={(nextValue) => handleSaveCustomerField('last_name', nextValue)}
                describeSaveError={describeNameError}
                maxLength={CUSTOMER_FIELD_MAX_LENGTH.last_name}
                placeholder={t('detail.placeholders.lastName')}
                emptyText={t('detail.empty.lastName')}
                ariaLabel={t('detail.aria.lastName')}
              />
            </div>
          </div>
        )}
        <CustomerSalutationSection customer={customer} onSaveText={handleSaveCustomerField} />
        <div className='flex items-center gap-2'>
          <Mail className='h-4 w-4 text-muted-foreground' />
          {/* w-full keeps the same flex basis the button has on its own; min-w-0 then lets it shrink below the
              address, so the text truncates instead of breaking inside `grok-bot`. */}
          <div className='w-full min-w-0'>
            <ContactValue
              kind='email'
              value={customer.email}
              onSave={(nextValue) => handleSaveCustomerField('email', nextValue)}
              describeSaveError={describeFieldError('email')}
              maxLength={CUSTOMER_FIELD_MAX_LENGTH.email}
              placeholder={t('detail.placeholders.email')}
              emptyText={t('detail.empty.email')}
              ariaLabel={t('detail.aria.email')}
            />
          </div>
        </div>
        <div className='flex items-center gap-2'>
          <Phone className='h-4 w-4 text-muted-foreground' />
          <ContactValue
            kind='phone'
            value={customer.phone}
            onSave={(nextValue) => handleSaveCustomerField('phone', nextValue)}
            maxLength={CUSTOMER_FIELD_MAX_LENGTH.phone}
            placeholder={t('detail.placeholders.phone')}
            emptyText={t('detail.empty.phone')}
            ariaLabel={t('detail.aria.phone')}
          />
        </div>
        <LazyNamespaceContentGate namespaces={['inventory']}>
          <TyreSetsSummary customerId={customer.id} />
        </LazyNamespaceContentGate>
        <div className='flex items-start gap-2'>
          <MapPin className='h-4 w-4 text-muted-foreground mt-1' />
          <div className='w-full space-y-1'>
            <InlineEdit
              mode='textarea'
              rows={3}
              value={customer.address_street}
              onSave={(nextValue) => handleSaveCustomerField('address_street', nextValue)}
              maxLength={CUSTOMER_FIELD_MAX_LENGTH.address_street}
              placeholder={t('detail.placeholders.street')}
              emptyText={t('detail.empty.street')}
              ariaLabel={t('detail.aria.street')}
            />
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-2'>
              <InlineEdit
                value={customer.address_zip}
                onSave={(nextValue) => handleSaveCustomerField('address_zip', nextValue)}
                maxLength={CUSTOMER_FIELD_MAX_LENGTH.address_zip}
                placeholder={t('detail.placeholders.zip')}
                emptyText={t('detail.empty.zip')}
                ariaLabel={t('detail.aria.zip')}
              />
              <InlineEdit
                value={customer.address_city}
                onSave={(nextValue) => handleSaveCustomerField('address_city', nextValue)}
                maxLength={CUSTOMER_FIELD_MAX_LENGTH.address_city}
                placeholder={t('detail.placeholders.city')}
                emptyText={t('detail.empty.city')}
                ariaLabel={t('detail.aria.city')}
              />
            </div>
            <InlineEdit
              value={customer.address_country}
              onSave={(nextValue) => handleSaveCustomerField('address_country', nextValue)}
              maxLength={CUSTOMER_FIELD_MAX_LENGTH.address_country}
              placeholder={t('detail.placeholders.country')}
              emptyText={t('detail.empty.country')}
              ariaLabel={t('detail.aria.country')}
            />
          </div>
        </div>
        <div className='pt-2 border-t'>
          <span className='text-sm font-medium'>{t('detail.fields.vatId')}:</span>
          <div className='mt-1'>
            <InlineEdit
              value={customer.vat_id}
              onSave={(nextValue) => handleSaveCustomerField('vat_id', nextValue)}
              describeSaveError={describeFieldError('vat_id')}
              maxLength={CUSTOMER_FIELD_MAX_LENGTH.vat_id}
              placeholder={t('detail.placeholders.vatId')}
              emptyText={t('detail.empty.vatId')}
              ariaLabel={t('detail.aria.vatId')}
            />
          </div>
        </div>
        <CustomerBillToField customer={customer} />
        <CustomFieldsSection
          entity='CUSTOMER'
          values={customer.custom_fields}
          onSaveField={(key, value) =>
            updateCustomer.mutateAsync({
              id: customer.id,
              data: { custom_fields: { [key]: value } },
            })
          }
        />
        <CustomerBlockEditorSection
          customerId={customer.id}
          blockLevel={customer.block_level}
          blockReason={customer.block_reason}
        />
        <CustomerPaymentTermsEditorSection
          customerId={customer.id}
          days={customer.payment_terms_days}
          text={customer.payment_terms_text}
        />
      </CardContent>
    </Card>
  )
}
