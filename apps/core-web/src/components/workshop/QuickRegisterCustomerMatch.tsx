import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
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

export type CustomerMatchChoice = { customerId: string } | { createNewCustomer: true }

interface QuickRegisterCustomerMatchProps {
    candidate: CustomerMatchCandidate | null
    disabled: boolean
    onChoose: (choice: CustomerMatchChoice) => void
}

/** Asks whether to use the customer behind the email or create a new one; scrolls the whole prompt into view and focuses the first button. */
export function QuickRegisterCustomerMatch({ candidate, disabled, onChoose }: QuickRegisterCustomerMatchProps) {
    const { t } = useTranslation('workshop')
    const containerRef = useRef<HTMLDivElement>(null)
    const useExistingRef = useRef<HTMLButtonElement>(null)
    useEffect(() => {
        if (!candidate) return
        containerRef.current?.scrollIntoView?.({ block: 'start' })
        useExistingRef.current?.focus({ preventScroll: true })
    }, [candidate])
    if (!candidate) return null
    return (
        <div ref={containerRef} role="alert" data-testid="customer-match" className="scroll-mt-16 space-y-2 rounded-md border border-warning/50 p-3 text-sm">
            <p className="font-medium">{t('quickRegister.match.title')}</p>
            <p>{candidate.phone ? `${candidate.name}, ${candidate.phone}` : candidate.name}</p>
            <div className="flex flex-col gap-2 sm:flex-row">
                <Button ref={useExistingRef} type="button" disabled={disabled} onClick={() => onChoose({ customerId: candidate.id })}>{t('quickRegister.match.useExisting')}</Button>
                <Button type="button" variant="outline" disabled={disabled} onClick={() => onChoose({ createNewCustomer: true })}>{t('quickRegister.match.createNew')}</Button>
            </div>
        </div>
    )
}
