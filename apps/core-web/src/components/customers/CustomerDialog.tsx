import { useState, useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import {
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from '@/components/ui/form'
import { InfoHint } from '@/components/ui/info-hint'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { CUSTOMER_FIELD_MAX_LENGTH } from '@/constants/field-limits'
import type { Customer } from '@/api/types'
import { isValidCustomerEmail, isValidCustomerPhone } from './customer-field-rules'
import { requiredIdentityRule } from './customer-name-rules'
import { customerBlockedReason, isPersonNameRequired, missingCustomerName } from './customer-identity'
import { useAuthSession } from '@/api/auth-session'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { canEditCustomerBlock } from '@/access/legacy-roles'
import { CustomerDialogBlockFields } from './CustomerBlockEditorSection'
import { CustomerAddressFields, CustomerBlockedReason, CustomerRequiredAddressFields, requiredLabelClass } from './CustomerAddressFields'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { CustomerMoreDetails } from './CustomerMoreDetails'
import { CustomerSalutationFields } from './CustomerSalutationFields'
import { CustomerFlatRateFarmerField } from './CustomerFlatRateFarmerField'
import { CustomerPaymentTermsFields } from './CustomerPaymentTermsFields'
import { CustomerPartsPricingFields } from './CustomerPartsPricingFields'
import { CustomerWarrantyPayerField } from './CustomerWarrantyPayerField'
import { CustomerPriceGroupField } from './CustomerPriceGroupField'
import { useCustomerDialogSubmit } from './use-customer-dialog-submit'
import { useCompanyCountry } from './use-company-country'
import { CreateCustomFieldsSection } from '@/components/custom-fields/CreateCustomFieldsSection'
import { CustomerDialogActions } from './CustomerDialogActions'
import { CustomerDuplicateWarning } from './CustomerDuplicateWarning'
import { DiscardGuardDialog } from '@/components/ui/discard-changes-dialog'

interface CustomerDialogProps {
    customer?: Customer
    trigger?: React.ReactNode
    open?: boolean
    onOpenChange?: (open: boolean) => void
    /** List create: offers "Anlegen und öffnen" next to "Anlegen"; both wait for the server and keep the dialog on a refusal. */
    withOpen?: boolean
    /** Create mode only: values the form starts with. */
    initialValues?: Partial<Customer>
}

const DEFAULT_CUSTOMER: Partial<Customer> = {
    type: 'PRIVATE',
    first_name: '',
    last_name: '',
    company_name: '',
    salutation: null,
    title: '',
    title_suffix: '',
    letter_salutation: '',
    email: '',
    contact_email_ok: false,
    phone: '',
    vat_id: '',
    address_street: '',
    address_city: '',
    address_zip: '',
    address_country: '',
    payment_terms_days: null,
    payment_terms_text: '',
    is_warranty_payer: false,
    payment_mode: null,
    credit_limit: '',
}

/** Edit starts from the customer; create from the defaults (company country), overlaid with `initialValues`. */
function formValues(companyCountry: string, customer?: Customer, initialValues?: Partial<Customer>): Partial<Customer> {
    return customer ?? { ...DEFAULT_CUSTOMER, address_country: companyCountry, ...initialValues }
}

export function CustomerDialog({ customer, trigger, open: controlledOpen, onOpenChange, withOpen, initialValues }: CustomerDialogProps) {
    const { t } = useTranslation('customers')
    useEffect(() => {
        void ensureNamespaceLoaded('customers')
    }, [])
    const [open, setOpen] = useState(false)
    const isEdit = !!customer
    const companyCountry = useCompanyCountry()

    const form = useForm<Partial<Customer>>({
        defaultValues: formValues(companyCountry, customer, initialValues),
    })

    const isOpen = controlledOpen ?? open
    const { onSubmit, onSubmitDefault, onCreateAnyway, duplicate, isPending, existingCustomer, failure, reset } = useCustomerDialogSubmit({
        customer,
        withOpen,
        fieldNames: Object.keys(DEFAULT_CUSTOMER),
        setError: form.setError,
        finish: () => {
            handleOpenChange(false)
            form.reset()
        },
    })

    useEffect(() => {
        form.reset(formValues(companyCountry, customer, initialValues))
    }, [companyCountry, customer, initialValues, form])

    const handleOpenChange = (newOpen: boolean) => {
        setOpen(newOpen)
        onOpenChange?.(newOpen)
        if (!newOpen) {
            reset()
            form.reset()
        }
    }

    const role = useAuthSession().data?.activeRole
    const canEditBlock = canEditCustomerBlock(role)
    const type = form.watch('type')
    const blockLevel = form.watch('block_level')
    const missing = missingCustomerName(form.watch())
    const blockedReason = customerBlockedReason(missing, t)
    const personNameRequired = isPersonNameRequired(type)
    const personNameLabelClass = requiredLabelClass(personNameRequired)

    return (
        <DiscardGuardDialog
            isOpen={isOpen}
            onOpenChange={handleOpenChange}
            form={form}
            trigger={trigger}
            fullScreenOnPhone
            className="sm:max-w-[600px]"
            onOpenAutoFocus={(event) => {
                event.preventDefault()
                form.setFocus(form.getValues('type') === 'COMPANY' ? 'company_name' : 'first_name')
            }}
        >
                <DialogHeader>
                    <DialogTitle>{isEdit ? t('dialog.editTitle') : t('dialog.addTitle')}</DialogTitle>
                </DialogHeader>
                <Form {...form}>
                    <form id="customer-dialog-form" noValidate onSubmit={form.handleSubmit(onSubmitDefault)} className="space-y-4">
                        <FormField
                            control={form.control}
                            name="type"
                            rules={{ deps: ['first_name', 'last_name', 'company_name'] }}
                            render={({ field }) => (
                                <FormItem>
                                    <FormLabel>{t('dialog.type')}</FormLabel>
                                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                                        <FormControl>
                                            <SelectTrigger>
                                                <SelectValue placeholder={t('dialog.selectType')} />
                                            </SelectTrigger>
                                        </FormControl>
                                        <SelectContent>
                                            <SelectItem value="PRIVATE">{t('dialog.private')}</SelectItem>
                                            <SelectItem value="COMPANY">{t('dialog.company')}</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        {type === 'COMPANY' && (
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                <FormField
                                    control={form.control}
                                    name="company_name"
                                    rules={requiredIdentityRule('company_name', t('dialog.errors.companyNameRequired'))}
                                    render={({ field }) => (
                                        <FormItem className="sm:col-span-2">
                                            <FormLabel className={REQUIRED_LABEL_CLASS}>{t('dialog.companyName')}</FormLabel>
                                            <FormControl>
                                                <Input aria-required {...field} value={field.value ?? ''} maxLength={CUSTOMER_FIELD_MAX_LENGTH.company_name} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                            </div>
                        )}

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <FormField
                                control={form.control}
                                name="first_name"
                                rules={{ deps: ['last_name'], ...requiredIdentityRule('first_name', t('dialog.errors.firstNameRequired')) }}
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel className={personNameLabelClass}>{t('dialog.firstName')}</FormLabel>
                                        <FormControl>
                                            <Input aria-required={personNameRequired} {...field} value={field.value ?? ''} maxLength={CUSTOMER_FIELD_MAX_LENGTH.first_name} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={form.control}
                                name="last_name"
                                rules={requiredIdentityRule('last_name', t('dialog.errors.nameRequired'))}
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel className={personNameLabelClass}>{t('dialog.lastName')}</FormLabel>
                                        <FormControl>
                                            <Input aria-required={personNameRequired} {...field} value={field.value ?? ''} maxLength={CUSTOMER_FIELD_MAX_LENGTH.last_name} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <FormField
                                control={form.control}
                                name="phone"
                                rules={{ validate: (value) => isValidCustomerPhone(value) || t('dialog.errors.phone') }}
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>{t('dialog.phone')}</FormLabel>
                                        <FormControl>
                                            <Input type="tel" autoComplete="tel" {...field} value={field.value ?? ''} maxLength={CUSTOMER_FIELD_MAX_LENGTH.phone} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={form.control}
                                name="email"
                                rules={{ validate: (value) => isValidCustomerEmail(value) || t('dialog.errors.email') }}
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>{t('dialog.email')}</FormLabel>
                                        <FormControl>
                                            <Input type="email" {...field} value={field.value ?? ''} maxLength={CUSTOMER_FIELD_MAX_LENGTH.email} />
                                        </FormControl>
                                        <FormMessage />
                                        {existingCustomer && form.formState.errors.email?.type === 'server' ? (
                                            <Button asChild variant="outline" size="sm" className="min-h-11">
                                                <Link to={`/customers/${existingCustomer.id}`}>{t('dialog.openExisting')}</Link>
                                            </Button>
                                        ) : null}
                                    </FormItem>
                                )}
                            />
                        </div>

                        <FormField
                            control={form.control}
                            name="contact_email_ok"
                            render={({ field }) => (
                                <FormItem>
                                    <div className="flex items-start gap-2 pr-3.5 sm:pr-0">
                                        <FormControl>
                                            <Checkbox
                                                checked={field.value === true}
                                                onCheckedChange={(checked) => field.onChange(checked === true)}
                                            />
                                        </FormControl>
                                        <FormLabel className="min-w-0 flex-1 font-normal leading-snug">
                                            {t('dialog.contactEmailOkLabel')}
                                        </FormLabel>
                                        <InfoHint label={t('dialog.contactEmailOkInfoAria')} data-testid="customer-contact-email-ok-hint">
                                            {t('dialog.contactEmailOkDescriptionEstimate')}
                                        </InfoHint>
                                    </div>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />

                        <CustomerRequiredAddressFields control={form.control} />

                        <CustomerMoreDetails control={form.control} setFocus={form.setFocus} customer={customer} companyCountry={companyCountry}>
                            <CustomerSalutationFields control={form.control} />
                            <CustomerAddressFields control={form.control} />
                            <CustomerPaymentTermsFields control={form.control} isEdit={isEdit} />
                            <CustomerFlatRateFarmerField control={form.control} companyCountry={companyCountry} />
                            <CustomerPriceGroupField control={form.control} enabled={isOpen} />
                            <CustomerPartsPricingFields control={form.control} enabled={isOpen} isNew={!isEdit} />
                            <CustomerWarrantyPayerField control={form.control} />
                            {canEditBlock ? (
                                <CustomerDialogBlockFields control={form.control} blockLevel={blockLevel} />
                            ) : null}
                        </CustomerMoreDetails>

                        <CreateCustomFieldsSection
                            entity="CUSTOMER"
                            disabled={isEdit}
                            value={form.watch('custom_fields')}
                            onChange={(value) => form.setValue('custom_fields', value)}
                        />
                    </form>
                </Form>
                <p className="text-xs text-muted-foreground">{t('dialog.requiredHint')}</p>
                <DialogFooter className="flex-col max-sm:gap-2 sm:flex-col sm:space-x-0">
                {failure ? (
                    <p role="alert" className="text-sm text-destructive">
                        {failure}
                    </p>
                ) : null}
                    <CustomerDuplicateWarning control={form.control} warning={duplicate} isPending={isPending} onCreateAnyway={form.handleSubmit(onCreateAnyway)} />
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <CustomerDialogActions
                            isEdit={isEdit}
                            withOpen={!!withOpen}
                            isPending={isPending}
                            blocked={missing.length > 0}
                            onCreateOnly={form.handleSubmit(onSubmit)}
                        />
                    </div>
                    <CustomerBlockedReason reason={blockedReason} />
                </DialogFooter>
        </DiscardGuardDialog>
    )
}
