import * as React from "react"
import { useTranslation } from "react-i18next"

import { normalizeApiError } from '@/api/api-error'
import type { FinanceSettings } from "@/api/types"
import { getErrorMessage } from '@/lib/error-utils'
import { invoicePrefixIssue, previewInvoiceNumber } from './settings-finance-invoice-number'

/** API codes that belong to the credit note series field (AUT-2948). */
const FIELD_ERROR_CODES = [
    'CREDIT_NOTE_PREFIX_INVALID',
    'CREDIT_NOTE_PREFIX_IN_USE',
    'CREDIT_NOTE_NUMBER_ALREADY_USED',
]

/** Next credit note number for the typed prefix; a prefix with and one without {YYYY} count separately. */
export function previewCreditNoteNumber(
    prefix: string,
    next: { yearly?: number; withoutYear?: number },
    now?: Date,
): string | null {
    const number = prefix.includes('{YYYY}') ? next.yearly : next.withoutYear
    if (number === undefined || invoicePrefixIssue(prefix)) return null
    return previewInvoiceNumber(prefix, number, now)
}

/** Credit note number series of the selected legal entity: value, preview and field error. */
export function useCreditNotePrefix(settings: FinanceSettings | undefined) {
    const { t } = useTranslation(['settings'])
    const stored = settings?.credit_note_prefix
    const [value, setValue] = React.useState("")
    const [showErrors, setShowErrors] = React.useState(false)
    const [serverError, setServerError] = React.useState<string | null>(null)

    React.useEffect(() => {
        setServerError(null)
        setValue(stored ?? "")
    }, [settings, stored])

    // Without a legal entity there is no series, so there is no field to check.
    const issue = stored === undefined ? null : invoicePrefixIssue(value)
    const issueError = issue
        ? t(issue === 'empty' ? 'finance.invoicing.prefixEmpty' : 'finance.invoicing.prefixInvalid')
        : null

    return {
        available: stored !== undefined,
        value,
        change: (next: string) => {
            setServerError(null)
            setValue(next)
        },
        error: serverError ?? (showErrors ? issueError : null),
        preview: serverError
            ? null
            : previewCreditNoteNumber(value, {
                yearly: settings?.next_credit_note_number,
                withoutYear: settings?.next_credit_note_number_without_year,
            }),
        /** Shows the field error from now on; true when the typed prefix cannot be saved. */
        checkBeforeSave: () => {
            setShowErrors(true)
            return issue !== null
        },
        payload: stored === undefined || value === stored ? {} : { credit_note_prefix: value },
        /** Shows a credit note API code at the field; false when the error is something else. */
        showApiError: (error: unknown): boolean => {
            const known = FIELD_ERROR_CODES.includes(normalizeApiError(error)?.code ?? '')
            if (known) setServerError(getErrorMessage(error, t('finance.toast.updateFailed')))
            return known
        },
    }
}

export type CreditNotePrefix = ReturnType<typeof useCreditNotePrefix>
