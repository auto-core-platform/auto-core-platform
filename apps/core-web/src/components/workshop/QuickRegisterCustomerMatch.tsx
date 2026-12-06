import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRegisterIntake } from '../../api/workshop'
import type { RegisterIntakePayload } from '../../api/types'
import { Button } from '../ui/button'
import { getErrorBody, getErrorCode } from '../../lib/error-utils'

const EMAIL_MATCH_CODE = 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH'

export interface CustomerMatchCandidate {
    id: string
    name: string
    phone?: string
}

/** The existing customer behind the 409 email match, or null for any other error. */
export function customerMatchFromError(error: unknown): CustomerMatchCandidate | null {
    if (getErrorCode(error) !== EMAIL_MATCH_CODE) return null
    const body = getErrorBody(error)
    const id = body?.candidateCustomerId
    const name = body?.candidateName
    if (typeof id !== 'string' || typeof name !== 'string') return null
    const phone = body?.candidatePhone
    return { id, name, phone: typeof phone === 'string' ? phone : undefined }
}

interface QuickRegisterCustomerMatchProps {
    match: CustomerMatch | null
    disabled: boolean
    onSubmit: (payload: RegisterIntakePayload) => void
}

export function QuickRegisterCustomerMatch({ match, disabled, onSubmit }: QuickRegisterCustomerMatchProps) {
    const { t } = useTranslation('workshop')
    if (!match) return null
    const { candidate, payload } = match
    return (
        <div role="alert" data-testid="customer-match" className="space-y-2 rounded-md border border-warning/50 p-3 text-sm">
            <p className="font-medium">{t('quickRegister.match.title')}</p>
            <p>{candidate.phone ? `${candidate.name}, ${candidate.phone}` : candidate.name}</p>
            <div className="flex flex-col gap-2 sm:flex-row">
                <Button type="button" disabled={disabled} onClick={() => onSubmit({ ...payload, customerId: candidate.id })}>{t('quickRegister.match.useExisting')}</Button>
                <Button type="button" variant="outline" disabled={disabled} onClick={() => onSubmit({ ...payload, createNewCustomer: true })}>{t('quickRegister.match.createNew')}</Button>
            </div>
        </div>
    )
}

export type CustomerMatch = { candidate: CustomerMatchCandidate; payload: RegisterIntakePayload }

/** Submits the quick registration and holds the email-match prompt that a 409 raises (AUT-1943). */
export function useQuickRegisterSubmit(callbacks: { onRegistered: () => void; onOtherError: (error: unknown) => void }) {
    const { t } = useTranslation('workshop')
    const mutation = useRegisterIntake()
    const [match, setMatch] = useState<CustomerMatch | null>(null)
    const submit = (payload: RegisterIntakePayload) => {
        mutation.mutate(payload, {
            onSuccess: () => {
                toast.success(t('quickRegister.success'))
                setMatch(null)
                callbacks.onRegistered()
            },
            onError: (error) => {
                const candidate = customerMatchFromError(error)
                if (candidate) setMatch({ candidate, payload })
                else callbacks.onOtherError(error)
            },
        })
    }
    return { isPending: mutation.isPending, match, submit, clearMatch: () => setMatch(null) }
}
