import { getErrorMessage, normalizeApiError } from '@/api/api-error'
import { Input } from '@/components/ui/input'

export type LocationTextField = 'name' | 'code'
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
            <label htmlFor={id} className="text-sm font-medium">{label}</label>
            <Input
                id={id}
                value={value}
                placeholder={placeholder}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                onChange={e => onChange(e.target.value)}
                required
            />
            {error ? <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p> : null}
        </div>
    )
}
