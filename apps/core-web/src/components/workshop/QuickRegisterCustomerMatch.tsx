import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../ui/button'
import { getErrorBody, getErrorCode } from '../../lib/error-utils'

const EMAIL_MATCH_CODE = 'WORKSHOP_INTAKE_CUSTOMER_EMAIL_MATCH'

export interface CustomerMatchCandidate {
    id: string
    name: string
    phone?: string
    /** True when the typed email belongs to this customer; false for a phone or name match. */
    emailMatch: boolean
}

/** The existing customer behind the 409 email match, or null for any other error. */
export function customerMatchFromError(error: unknown): CustomerMatchCandidate | null {
    if (getErrorCode(error) !== EMAIL_MATCH_CODE) return null
    const body = getErrorBody(error)
    const id = body?.candidateCustomerId
    const name = body?.candidateName
    if (typeof id !== 'string' || typeof name !== 'string') return null
    const phone = body?.candidatePhone
    return { id, name, phone: typeof phone === 'string' ? phone : undefined, emailMatch: body?.candidateEmailMatch === true }
}

export type CustomerMatchChoice =
    | { customerId: string; /** The advisor confirmed this phone for the existing customer; the caller saves it, the register call ignores it. */ updatePhone?: string }
    | { createNewCustomer: true }

interface QuickRegisterCustomerMatchProps {
    candidate: CustomerMatchCandidate | null
    disabled: boolean
    onChoose: (choice: CustomerMatchChoice) => void
    /** Email and phone typed into the form. */
    entered?: { email?: string; phone?: string }
}

type Step = 'choose' | 'phone'

const digitsOf = (phone: string) => phone.replace(/\D/g, '')

/** The phone the advisor typed when it differs from the existing customer's one. */
export function differingPhone(entered: string | undefined, existing: string | undefined): string | null {
    const typed = entered?.trim()
    if (!typed) return null
    return digitsOf(typed) === digitsOf(existing ?? '') ? null : typed
}

/** Asks whether to use the customer behind the email or create a new one; scrolls the whole prompt into view and focuses the first button. */
export function QuickRegisterCustomerMatch({ candidate, disabled, onChoose, entered }: QuickRegisterCustomerMatchProps) {
    const { t } = useTranslation('workshop')
    const containerRef = useRef<HTMLDivElement>(null)
    const useExistingRef = useRef<HTMLButtonElement>(null)
    const [step, setStep] = useState<Step>('choose')
    useEffect(() => {
        setStep('choose')
        if (!candidate) return
        containerRef.current?.scrollIntoView?.({ block: 'start' })
        useExistingRef.current?.focus({ preventScroll: true })
    }, [candidate])
    // A longer step must stay fully in view on a phone.
    useEffect(() => {
        if (step !== 'choose') containerRef.current?.scrollIntoView?.({ block: 'start' })
    }, [step])
    if (!candidate) return null
    const newPhone = differingPhone(entered?.phone, candidate.phone)
    return (
        <div ref={containerRef} role="alert" data-testid="customer-match" className="scroll-mt-16 space-y-2 rounded-md border border-warning/50 p-3 text-sm">
            <p className="font-medium">{t('quickRegister.match.title')}</p>
            <p>{candidate.phone ? `${candidate.name}, ${candidate.phone}` : candidate.name}</p>
            {candidate.emailMatch && entered?.email?.trim() ? (
                <p data-testid="customer-match-shared-email">{t('quickRegister.match.emailShared', { name: candidate.name })}</p>
            ) : null}
            {step === 'choose' ? (
                <div className="flex flex-col gap-2 sm:flex-row">
                    <Button ref={useExistingRef} type="button" className="min-h-11" disabled={disabled} onClick={() => (newPhone ? setStep('phone') : onChoose({ customerId: candidate.id }))}>{t('quickRegister.match.useExisting')}</Button>
                    <Button type="button" variant="outline" className="min-h-11" disabled={disabled} onClick={() => onChoose({ createNewCustomer: true })}>{t('quickRegister.match.createNew')}</Button>
                </div>
            ) : null}
            {step === 'phone' && newPhone ? (
                <PhoneStep candidate={candidate} phone={newPhone} disabled={disabled} onChoose={onChoose} onBack={() => setStep('choose')} />
            ) : null}
        </div>
    )
}

interface StepProps {
    disabled: boolean
    onChoose: (choice: CustomerMatchChoice) => void
    onBack: () => void
}

/** Before the existing customer is used: save the typed phone for them, or leave theirs as it is. */
function PhoneStep({ candidate, phone, disabled, onChoose, onBack }: StepProps & { candidate: CustomerMatchCandidate; phone: string }) {
    const { t } = useTranslation('workshop')
    const question = candidate.phone
        ? t('quickRegister.match.phoneReplace', { name: candidate.name, old: candidate.phone, phone })
        : t('quickRegister.match.phoneAdd', { name: candidate.name, phone })
    return (
        <div className="space-y-2" data-testid="customer-match-phone">
            <p>{question}</p>
            <div className="flex flex-col gap-2 sm:flex-row">
                <Button type="button" className="min-h-11" disabled={disabled} onClick={() => onChoose({ customerId: candidate.id, updatePhone: phone })}>{t('quickRegister.match.phoneSave')}</Button>
                <Button type="button" variant="outline" className="min-h-11" disabled={disabled} onClick={() => onChoose({ customerId: candidate.id })}>{t('quickRegister.match.phoneKeep')}</Button>
                <Button type="button" variant="ghost" className="min-h-11" disabled={disabled} onClick={onBack}>{t('quickRegister.match.back')}</Button>
            </div>
        </div>
    )
}
