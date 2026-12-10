import type { FieldErrors, UseFormRegister, UseFormRegisterReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import type { RegisterIntakePayload } from '../../api/types'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** A required text field counts as filled only with non-blank content. */
const isFilled = (value: string | undefined) => Boolean(value?.trim())

function EmailField({ invalid, registration }: { invalid: boolean; registration: UseFormRegisterReturn }) {
    const { t } = useTranslation('workshop')
    return (
        <>
            <Label htmlFor="email">{t('quickRegister.email')}</Label>
            <Input
                id="email"
                type="email"
                aria-invalid={invalid}
                aria-describedby={invalid ? 'email-error' : undefined}
                {...registration}
            />
            {invalid && <span id="email-error" className="text-destructive text-xs">{t('quickRegister.emailInvalid')}</span>}
        </>
    )
}

function NameField({ name, register, errors, required }: {
    name: 'firstName' | 'lastName'
    register: UseFormRegister<RegisterIntakePayload>
    errors: FieldErrors<RegisterIntakePayload>
    required: boolean
}) {
    const { t } = useTranslation('workshop')
    return (
        <div className="space-y-2">
            <Label htmlFor={name}>{t(`quickRegister.${name}`)}</Label>
            <Input
                id={name}
                aria-invalid={Boolean(errors[name])}
                aria-describedby={errors[name] ? `${name}-error` : undefined}
                {...register(name, { validate: required ? isFilled : undefined })}
            />
            {errors[name] && <span id={`${name}-error`} className="text-destructive text-xs">{t('quickRegister.required')}</span>}
        </div>
    )
}

/** Name, email and phone of a customer the registration creates; names are required only while this block is in use. */
export function QuickRegisterNewCustomerFields({ register, errors, required }: {
    register: UseFormRegister<RegisterIntakePayload>
    errors: FieldErrors<RegisterIntakePayload>
    required: boolean
}) {
    const { t } = useTranslation('workshop')
    return (
        <div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <NameField name="firstName" register={register} errors={errors} required={required} />
                <NameField name="lastName" register={register} errors={errors} required={required} />
            </div>
            <div className="space-y-2 mt-2">
                <EmailField invalid={Boolean(errors.email)} registration={register('email', { pattern: EMAIL_PATTERN })} />
            </div>
            <div className="space-y-2 mt-2">
                <Label htmlFor="phone">{t('quickRegister.phone')}</Label>
                <Input id="phone" type="tel" autoComplete="tel" {...register('phone')} />
            </div>
        </div>
    )
}
