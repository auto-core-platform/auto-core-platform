import { useEffect, useRef } from 'react'

import { getErrorMessage, normalizeApiError } from '@/api/api-error'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'

export type LocationTextField = 'name' | 'code'
/** Error code of an empty (or blank) name/code: the same one the API answers with, so client and server read alike. */
const LOCATION_FIELD_REQUIRED = 'LOCATION_FIELD_BLANK'
/** Error code of a code with characters outside A-Z, 0-9 and "-": the same one the API answers with. */
const LOCATION_CODE_INVALID_CHARS = 'LOCATION_CODE_INVALID_CHARS'
const LOCATION_CODE_PATTERN = /^[A-Z0-9-]+$/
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
    focusOnMount?: boolean
    id: string
    label: string
    value: string
    errorCode?: string
    placeholder?: string
    onChange: (value: string) => void
}

/** Label, input and localized field error of a location name or code; the entered value stays after a rejection. */
export function LocationTextInput({ id, label, value, errorCode, placeholder, focusOnMount, onChange }: LocationTextInputProps) {
    const inputRef = useRef<HTMLInputElement>(null)
    useEffect(() => {
        if (focusOnMount) inputRef.current?.focus({ preventScroll: true })
    }, [focusOnMount])
    const error = errorCode ? getErrorMessage({ data: { code: errorCode } }) : null
    return (
        <div className="space-y-2">
            <label htmlFor={id} className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{label}</label>
            <Input
                id={id}
                value={value}
                placeholder={placeholder}
                aria-required
                ref={inputRef}
                {...fieldInvalidProps(`${id}-error`, error)}
                onChange={e => onChange(e.target.value)}
            />
            <FieldError id={`${id}-error`} message={error} />
        </div>
    )
}

/** Codes are typed upper-case, as the API stores them (so scanner and typed input match). */
export const upperCaseLocationCode = (value: string) => value.toUpperCase()

/**
 * Code error code for characters outside A-Z, 0-9 and "-". A legacy code the user leaves unchanged (`originalCode`)
 * stays valid, so renaming a location never forces a code change.
 */
export function locationCodeCharsError(code: string, originalCode?: string): string | undefined {
    const value = code.trim()
    if (!value || value === originalCode) return undefined
    return LOCATION_CODE_PATTERN.test(value.toUpperCase()) ? undefined : LOCATION_CODE_INVALID_CHARS
}

/** Name and code are required: blank ones get the "may not be empty" code, a bad code its character error. */
export function locationRequiredErrors(values: { name: string; code: string }, originalCode?: string): LocationFieldErrors {
    const codeError = values.code.trim() ? locationCodeCharsError(values.code, originalCode) : LOCATION_FIELD_REQUIRED
    return {
        ...(values.name.trim() ? {} : { name: LOCATION_FIELD_REQUIRED }),
        ...(codeError ? { code: codeError } : {}),
    }
}
