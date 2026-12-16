import { getErrorMessage, normalizeApiError } from '@/api/api-error'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'

export type LocationTextField = 'name' | 'code'
/** Error code of an empty (or blank) name/code: the same one the API answers with, so client and server read alike. */
const LOCATION_FIELD_REQUIRED = 'LOCATION_FIELD_BLANK'
export type LocationFieldErrors = Partial<Record<LocationTextField, string>>

/** Maps the `field_issues` of a rejected location save (400) to error codes per field; `{}` when not field-bound. */
export function locationFieldErrorsFromApi(error: unknown): LocationFieldErrors {
    const errors: LocationFieldErrors = {}
    for (const { field, code } of normalizeApiError(error)?.violations ?? []) {
        if ((field === 'name' || field === 'code') && code) errors[field] = code
    }
    return errors
}

interface LocationTextInputProps {
    id: string
    label: string
    value: string
    errorCode?: string
    placeholder?: string
    onChange: (value: string) => void
}

/** Label, input and localized field error of a location name or code; the entered value stays after a rejection. */
export function LocationTextInput({ id, label, value, errorCode, placeholder, onChange }: LocationTextInputProps) {
    const error = errorCode ? getErrorMessage({ data: { code: errorCode } }) : null
    return (
        <div className="space-y-2">
            <label htmlFor={id} className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{label}</label>
            <Input
                id={id}
                value={value}
                placeholder={placeholder}
                aria-required
                {...fieldInvalidProps(`${id}-error`, error)}
                onChange={e => onChange(e.target.value)}
            />
            <FieldError id={`${id}-error`} message={error} />
        </div>
    )
}

/** Name and code are required: blank ones get the "may not be empty" code before anything is sent. */
export function locationRequiredErrors(values: { name: string; code: string }): LocationFieldErrors {
    return {
        ...(values.name.trim() ? {} : { name: LOCATION_FIELD_REQUIRED }),
        ...(values.code.trim() ? {} : { code: LOCATION_FIELD_REQUIRED }),
    }
}
