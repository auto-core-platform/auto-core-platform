import { CustomerPayerRequirements } from './CustomerPayerRequirements'
import { useId, useState } from 'react'
import { Phone, Mail, MapPin } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useCompanyCountry } from '@/components/customers/use-company-country'
import { useAccess } from '@/access/use-access'
import { canUpdateCustomer } from '@/features/actions/action-role-predicates'
import { formatCountryName } from './customer-country'
import { formatCustomerName } from '@/lib/format-customer-name'
import { isDiscardedUpdate } from '@/api/customer-conflict'
import { useUpdateCustomer } from '@/api/customers'
import { CUSTOMER_FIELD_MAX_LENGTH, type CustomerField } from '@/constants/field-limits'
import { ContactValue } from '@/components/contact/ContactValue'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { isCustomerUpdateOptimisticEligible } from '@/features/interaction/customer-vehicle-update-eligibility'
import { ClientValidationError } from '@/api/api-error'
import { missingCustomerNameField } from '@/components/customers/customer-name-rules'
import { missingCustomerAddress } from '@/components/customers/customer-identity'
import { FieldSaveFailures, useOptimisticFieldSave } from '@/features/interaction/use-optimistic-field-save'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { LegacyNumbers } from '@/components/LegacyNumbers'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { TyreSetsSummary } from '@/features/tyre-storage/TyreSetsSummary'
import { CustomFieldsSection } from '@/components/custom-fields/CustomFieldsSection'
import { CustomerSalutationSection } from './CustomerSalutationSection'
import { CustomerBlockEditorSection } from '@/components/customers/CustomerBlockEditorSection'
import { CustomerPaymentTermsEditorSection } from '@/components/customers/CustomerPaymentTermsEditorSection'
import { CustomerCollectiveBillingSection } from '@/components/customers/CustomerCollectiveBillingSection'
import { AddressIncompleteBadge, NeededForOrdersHint } from './CustomerAddressNeeded'
import { CustomerBillToField } from './CustomerBillToField'
import { CustomerContactPerson } from './CustomerContactPerson'
import { CustomerEmailConfirmation } from './CustomerEmailConfirmation'
import type { CustomerDetailResponse } from './customer-detail-model'
import { CustomerSharedEmailHint } from '@/components/customers/CustomerSharedEmailHint'
import { describeCustomerFieldError, hasCustomerFieldError } from './customer-field-error'
import { describeAddressFieldError } from './customer-address-error'
import { CustomerAddressBlockEditor } from './CustomerAddressBlockEditor'
import { CustomerFieldConflictDialog } from './CustomerFieldConflictDialog'
import { toastCustomerSaved } from '@/components/customers/customer-values'
import { ContactCardMoreSection, ContactCardMoreToggle } from './CustomerContactCardMore'
import { useNewAddressConsentPrompt } from './NewAddressConsentPrompt'

const NAME_FIELDS: readonly CustomerField[] = ['first_name', 'last_name', 'company_name']

/** ZIP and country check each other on the server (AUT-2828), so they are confirmed there like the names. */
const ADDRESS_CHECKED_FIELDS: readonly CustomerField[] = ['address_zip', 'address_country']

/** Names, ZIP and country are server-confirmed (AUT-2372, AUT-2828): a refusal keeps the editor open with its reason, never a reload offer. */
const isOptimisticField = (field: CustomerField) =>
  !NAME_FIELDS.includes(field) && !ADDRESS_CHECKED_FIELDS.includes(field) && isCustomerUpdateOptimisticEligible({ data: { [field]: '' } })

/** One inline edit: the entry and the value the editor started from (AUT-4447). */
type FieldEdit = { next: string; seen: string }

function useSaveCustomerField(customerId: string, onContactSaved: (field: CustomerField, value: string) => void) {
  const { t } = useTranslation('customers')
  const updateCustomer = useUpdateCustomer()

  // The refusal's code is translated (never the English API text); a reason shown at an open editor needs no toast.
  return useOptimisticFieldSave<CustomerField, FieldEdit>({
    save: (field, edit) =>
      updateCustomer.mutateAsync({ id: customerId, data: { [field]: edit.next }, seen: { [field]: edit.seen } }),
    isOptimistic: (field, edit) => isOptimisticField(field) && isCustomerUpdateOptimisticEligible({ data: { [field]: edit.next } }),
    onSaved: (result, field, edit) => {
      toastCustomerSaved(result, t('detail.updated'), t('conflict.kept'))
      // The entry the user gave up in a conflict was never stored: there is nothing to ask about.
      if (!isDiscardedUpdate(result)) onContactSaved(field, edit.next)
    },
    successMessage: t('detail.updated'),
    failureMessage: t('detail.updateFailed'),
    isShownAtField: (error, field) => !isOptimisticField(field) && hasCustomerFieldError(error, field),
  })
}

/** Reason at a field: a name check of this card first, then the API's code (taken e-mail, invalid UID, 400). */
const describeFieldError = (field: CustomerField) => (error: unknown) =>
  error instanceof ClientValidationError ? error.userMessage : describeCustomerFieldError(error, field)

export function CustomerContactCard({ customer }: { customer: CustomerDetailResponse }) {
  const { t, i18n } = useTranslation('customers')
  const updateCustomer = useUpdateCustomer()
  const companyCountry = useCompanyCountry()
  const { askAfterSave, prompt: consentPrompt } = useNewAddressConsentPrompt(customer.id)
  const { saveField, failures, retry, dismiss } = useSaveCustomerField(customer.id, askAfterSave)
  const [expanded, setExpanded] = useState(false)
  const moreId = useId()
  const moreIds = [`${moreId}-identity`, `${moreId}-salutation`, `${moreId}-details`]
  // A private customer's names cannot be cleared (both are required): say so at the field before sending, as the create dialog does.
  const handleSaveCustomerField = (field: CustomerField, value: string, seen: string) => {
    const missing = NAME_FIELDS.includes(field) ? missingCustomerNameField({ ...customer, [field]: value }) : null
    if (missing) {
      throw new ClientValidationError(
        missing === 'company_name' ? t('dialog.errors.companyNameRequired') : t('dialog.errors.namesRequired'),
        'name',
      )
    }
    return saveField(field, { next: value, seen })
  }
  // A refused ZIP names the stored country; a refused country names the ZIP it clashes with (AUT-2828).
  const describeAddressError = (field: 'address_zip' | 'address_country') => (error: unknown) =>
    describeAddressFieldError(error, field, t, {
      country: field === 'address_zip' ? (customer.address_country ?? '') : null,
      companyCountry,
      zip: customer.address_zip ?? '',
      language: i18n.language,
    }) ?? describeFieldError(field)(error)
  const missingAddress = missingCustomerAddress(customer)
  // Without `customer.update` every field is plain text, and an empty one is a dash, not an "add" prompt (AUT-2826).
  const readOnly = !canUpdateCustomer(useAccess())
  const empty = (prompt: string) => (readOnly ? '—' : prompt)
  const record = formatCustomerName(customer)

  return (
    <Card className='lg:col-span-1' data-testid='customer-contact-card'>
      <CardHeader>
        <div className='flex flex-wrap items-center gap-2'>
          <CardTitle className='text-base font-semibold'>{t('detail.contactInformation')}</CardTitle>
          <AddressIncompleteBadge missing={missingAddress} />
        </div>
      </CardHeader>
      <CardContent className='space-y-4'>
        <FieldSaveFailures
          failures={failures}
          message={(field) => t('detail.fieldSaveFailed', { record, field: t(`detail.fieldLabels.${field}`) })}
          onRetry={retry}
          onDismiss={dismiss}
        />
        <ContactCardMoreSection id={moreIds[0]} expanded={expanded}>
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
                  onSave={(nextValue, startValue) => handleSaveCustomerField('company_name', nextValue, startValue)}
                  describeSaveError={describeFieldError('company_name')}
                  maxLength={CUSTOMER_FIELD_MAX_LENGTH.company_name}
                  placeholder={t('detail.placeholders.companyName')}
                  emptyText={empty(t('detail.empty.companyName'))}
                  ariaLabel={t('detail.aria.companyName')}
                  readOnly={readOnly}
                />
              </div>
            </div>
          ) : (
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-2'>
              <div>
                <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.firstName')}</div>
                <InlineEdit
                  value={customer.first_name}
                  onSave={(nextValue, startValue) => handleSaveCustomerField('first_name', nextValue, startValue)}
                  describeSaveError={describeFieldError('first_name')}
                  maxLength={CUSTOMER_FIELD_MAX_LENGTH.first_name}
                  placeholder={t('detail.placeholders.firstName')}
                  emptyText={empty(t('detail.empty.firstName'))}
                  ariaLabel={t('detail.aria.firstName')}
                  readOnly={readOnly}
                />
              </div>
              <div>
                <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.lastName')}</div>
                <InlineEdit
                  value={customer.last_name}
                  onSave={(nextValue, startValue) => handleSaveCustomerField('last_name', nextValue, startValue)}
                  describeSaveError={describeFieldError('last_name')}
                  maxLength={CUSTOMER_FIELD_MAX_LENGTH.last_name}
                  placeholder={t('detail.placeholders.lastName')}
                  emptyText={empty(t('detail.empty.lastName'))}
                  ariaLabel={t('detail.aria.lastName')}
                  readOnly={readOnly}
                />
              </div>
            </div>
          )}
        </ContactCardMoreSection>
        {/* Outside "Mehr": a missing contact person must show on phones too (AUT-2994). */}
        {customer.type === 'COMPANY' ? (
          <CustomerContactPerson key={customer.id} customer={customer} readOnly={readOnly}>
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-2'>
              <div>
                <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.contactFirstName')}</div>
                <InlineEdit
                  value={customer.first_name}
                  onSave={(nextValue, startValue) => handleSaveCustomerField('first_name', nextValue, startValue)}
                  describeSaveError={describeFieldError('first_name')}
                  maxLength={CUSTOMER_FIELD_MAX_LENGTH.first_name}
                  placeholder={t('detail.placeholders.firstName')}
                  emptyText={empty(t('detail.empty.firstName'))}
                  ariaLabel={t('detail.aria.contactFirstName')}
                  readOnly={readOnly}
                />
              </div>
              <div>
                <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.contactLastName')}</div>
                <InlineEdit
                  value={customer.last_name}
                  onSave={(nextValue, startValue) => handleSaveCustomerField('last_name', nextValue, startValue)}
                  describeSaveError={describeFieldError('last_name')}
                  maxLength={CUSTOMER_FIELD_MAX_LENGTH.last_name}
                  placeholder={t('detail.placeholders.lastName')}
                  emptyText={empty(t('detail.empty.lastName'))}
                  ariaLabel={t('detail.aria.contactLastName')}
                  readOnly={readOnly}
                />
              </div>
            </div>
          </CustomerContactPerson>
        ) : null}
        <ContactCardMoreSection id={moreIds[1]} expanded={expanded}>
          <CustomerSalutationSection customer={customer} readOnly={readOnly} onSaveText={handleSaveCustomerField} />
        </ContactCardMoreSection>
        <div className='flex items-center gap-2'>
          <Mail className='h-4 w-4 text-muted-foreground' />
          {/* w-full keeps the same flex basis the button has on its own; min-w-0 then lets it shrink below the
              address, so the text truncates instead of breaking inside `grok-bot`. */}
          <div id='customer-email-field' className='w-full min-w-0'>
            <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.email')}</div>
            <ContactValue
              kind='email'
              value={customer.email}
              onSave={(nextValue, startValue) => handleSaveCustomerField('email', nextValue, startValue)}
              describeSaveError={describeFieldError('email')}
              maxLength={CUSTOMER_FIELD_MAX_LENGTH.email}
              placeholder={t('detail.placeholders.email')}
              emptyText={empty(t('detail.empty.email'))}
              ariaLabel={t('detail.aria.email')}
              readOnly={readOnly}
            />
            <CustomerSharedEmailHint email={customer.email ?? ''} excludeId={customer.id} />
            <CustomerEmailConfirmation key={customer.id} customer={customer} />
          </div>
        </div>
        <div className='flex items-center gap-2'>
          <Phone className='h-4 w-4 text-muted-foreground' />
          <div className='w-full min-w-0'>
            <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.phone')}</div>
          <ContactValue
            kind='phone'
            value={customer.phone}
            onSave={(nextValue, startValue) => handleSaveCustomerField('phone', nextValue, startValue)}
            maxLength={CUSTOMER_FIELD_MAX_LENGTH.phone}
            placeholder={t('detail.placeholders.phone')}
            emptyText={empty(t('detail.empty.phone'))}
            ariaLabel={t('detail.aria.phone')}
            readOnly={readOnly}
          />
          </div>
        </div>
        <div className='flex items-start gap-2'>
          <MapPin className='h-4 w-4 text-muted-foreground mt-1' />
          <div className='w-full space-y-1'>
            <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.street')}</div>
            <InlineEdit
              value={customer.address_street}
              onSave={(nextValue, startValue) => handleSaveCustomerField('address_street', nextValue, startValue)}
              describeSaveError={describeFieldError('address_street')}
              maxLength={CUSTOMER_FIELD_MAX_LENGTH.address_street}
              placeholder={t('detail.placeholders.street')}
              emptyText={empty(t('detail.empty.street'))}
              ariaLabel={t('detail.aria.street')}
              readOnly={readOnly}
            />
            <NeededForOrdersHint field='address_street' missing={missingAddress} />
            <div className='grid grid-cols-1 sm:grid-cols-2 gap-2'>
              <div>
                <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.zip')}</div>
                <InlineEdit
                  value={customer.address_zip}
                  onSave={(nextValue, startValue) => handleSaveCustomerField('address_zip', nextValue, startValue)}
                  describeSaveError={describeAddressError('address_zip')}
                  maxLength={CUSTOMER_FIELD_MAX_LENGTH.address_zip}
                  placeholder={t('detail.placeholders.zip')}
                  emptyText={empty(t('detail.empty.zip'))}
                  ariaLabel={t('detail.aria.zip')}
                  readOnly={readOnly}
                />
                <NeededForOrdersHint field='address_zip' missing={missingAddress} />
              </div>
              <div>
                <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.city')}</div>
                <InlineEdit
                  value={customer.address_city}
                  onSave={(nextValue, startValue) => handleSaveCustomerField('address_city', nextValue, startValue)}
                  describeSaveError={describeFieldError('address_city')}
                  maxLength={CUSTOMER_FIELD_MAX_LENGTH.address_city}
                  placeholder={t('detail.placeholders.city')}
                  emptyText={empty(t('detail.empty.city'))}
                  ariaLabel={t('detail.aria.city')}
                  readOnly={readOnly}
                />
                <NeededForOrdersHint field='address_city' missing={missingAddress} />
              </div>
            </div>
            <div className='text-xs text-muted-foreground mb-1'>{t('detail.fields.country')}</div>
            <InlineEdit
              value={customer.address_country}
              formatDisplay={(value) => formatCountryName(value, i18n.language)}
              onSave={(nextValue, startValue) => handleSaveCustomerField('address_country', nextValue, startValue)}
              describeSaveError={describeAddressError('address_country')}
              maxLength={CUSTOMER_FIELD_MAX_LENGTH.address_country}
              placeholder={t('detail.placeholders.country')}
              emptyText={empty(t('detail.empty.country'))}
              ariaLabel={t('detail.aria.country')}
              readOnly={readOnly}
            />
            {readOnly ? null : <CustomerAddressBlockEditor customer={customer} />}
          </div>
        </div>
        <ContactCardMoreSection id={moreIds[2]} expanded={expanded}>
          <div className='pt-2 border-t'>
            <span className='text-sm font-medium'>{t('detail.fields.vatId')}:</span>
            <div className='mt-1'>
              <InlineEdit
                value={customer.vat_id}
                onSave={(nextValue, startValue) => handleSaveCustomerField('vat_id', nextValue, startValue)}
                describeSaveError={describeFieldError('vat_id')}
                maxLength={CUSTOMER_FIELD_MAX_LENGTH.vat_id}
                placeholder={t('detail.placeholders.vatId')}
                emptyText={empty(t('detail.empty.vatId'))}
                ariaLabel={t('detail.aria.vatId')}
                readOnly={readOnly}
              />
            </div>
          </div>
          <LazyNamespaceContentGate namespaces={['inventory']}>
            <TyreSetsSummary customerId={customer.id} />
          </LazyNamespaceContentGate>
          <CustomerBillToField customer={customer} />
          {/* A disabled fieldset switches off every control of the custom fields without `customer.update`. */}
          <fieldset disabled={readOnly} className='min-w-0'>
            <CustomFieldsSection
              entity='CUSTOMER'
              values={customer.custom_fields}
              onSaveField={(key, value, seen) =>
                updateCustomer.mutateAsync({
                  id: customer.id,
                  data: { custom_fields: { [key]: value } },
                  seen: { custom_fields: { [key]: seen } },
                })
              }
            />
          </fieldset>
          <CustomerBlockEditorSection
            customerId={customer.id}
            blockLevel={customer.block_level}
            blockReason={customer.block_reason}
          />
          <CustomerPaymentTermsEditorSection
            customerId={customer.id}
            days={customer.payment_terms_days}
            text={customer.payment_terms_text}
            mode={customer.payment_mode}
            creditLimit={customer.credit_limit}
            partsDiscount={customer.parts_discount_percent}
          />
          {/* The API sends this value only while the platform flag is on (AUT-4526). */}
          {customer.counter_collective_billing !== undefined && (
            <CustomerCollectiveBillingSection
              key={`collective-billing-${customer.id}`}
              customerId={customer.id}
              enabled={customer.counter_collective_billing}
            />
          )}
          {customer.type === 'COMPANY' && !readOnly && (
            <CustomerPayerRequirements
              key={customer.id}
              customerId={customer.id}
              orderNumber={customer.requires_order_number ?? false}
              approval={customer.requires_approval ?? false}
            />
          )}
        </ContactCardMoreSection>
        <ContactCardMoreToggle controls={moreIds} expanded={expanded} onToggle={() => setExpanded((open) => !open)} />
        <CustomerFieldConflictDialog />
        {consentPrompt}
      </CardContent>
    </Card>
  )
}
